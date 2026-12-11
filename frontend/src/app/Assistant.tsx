import { ArrowUp, BookOpen, CalendarClock, ClipboardList, Lock, RotateCcw, Users, Wallet, X, type LucideIcon } from 'lucide-react'
import { t } from '../lib/i18n'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { api, ApiError } from '../api/client'
import type { User } from '../api/types'
import { can, useUser } from './auth'

type Msg = { role: 'user' | 'assistant'; content: string; error?: boolean }
const KEY = 'af-assistant'

const load = (): Msg[] => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Msg[] } catch { return [] } }
const keep = (m: Msg[]) => { try { sessionStorage.setItem(KEY, JSON.stringify(m.slice(-30))) } catch { /* private mode */ } }

/** Questions to start with, matched to what this person can see. */
function suggestions(u: User): { q: string; icon: LucideIcon }[] {
  const out: { q: string; icon: LucideIcon }[] = []
  if (can(u, 'attendance.view')) out.push({ q: 'من تأخر أو غاب اليوم؟', icon: CalendarClock })
  if (can(u, 'leaves.decide') || can(u, 'leaves.final')) out.push({ q: 'ما طلبات الإجازة التي تنتظر القرار؟', icon: ClipboardList })
  if (can(u, 'payroll.view') || can(u, 'payroll.manage')) out.push({ q: 'لخّص لي رواتب هذا الشهر', icon: Wallet })
  if (can(u, 'users.view')) out.push({ q: 'كم موظفاً في كل فرع؟', icon: Users })
  if (can(u, 'tasks.view')) out.push({ q: 'ما المهام المتأخرة الآن؟', icon: ClipboardList })
  if (u.branch) out.push({ q: 'كم ساعة عملت هذا الشهر؟', icon: CalendarClock })
  out.push({ q: 'كيف أقدّم طلب إجازة؟', icon: BookOpen })
  if (can(u, 'users.manage')) out.push({ q: 'كيف أضيف موظفاً جديداً؟', icon: BookOpen })
  return out.slice(0, 6)
}

/** The assistant's face: a glowing ball with two blinking eyes. */
export function AiOrb({ size = 36 }: { size?: number; look?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => { const el = ref.current; if (el) { balls.add(el); follow() } return () => { if (el) balls.delete(el) } }, [])
  return <span ref={ref} className="ai-ball" style={{ width: size, height: size }} aria-hidden="true"><i /><i /></span>
}

// Every face on screen looks toward the mouse: one listener for all, updated once per frame.
const balls = new Set<HTMLElement>()
let pointer: { x: number; y: number } | null = null
let frame = 0
let listening = false
function aim() {
  frame = 0
  if (!pointer) return
  for (const el of balls) {
    const r = el.getBoundingClientRect()
    const dx = pointer.x - (r.left + r.width / 2), dy = pointer.y - (r.top + r.height / 2)
    const d = Math.hypot(dx, dy) || 1
    const reach = Math.min(1, d / 220) * r.width * 0.13
    el.style.setProperty('--ex', `${((dx / d) * reach).toFixed(2)}px`)
    el.style.setProperty('--ey', `${((dy / d) * reach * 0.8).toFixed(2)}px`)
  }
}
function follow() {
  if (listening || typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  listening = true
  window.addEventListener('pointermove', (e) => { pointer = { x: e.clientX, y: e.clientY }; if (!frame) frame = requestAnimationFrame(aim) }, { passive: true })
}

export function AssistantButton() {
  const [open, setOpen] = useState(false)
  const [seed, setSeed] = useState<string | null>(null)
  const [enabled, setEnabled] = useState<boolean | null>(null)
  // Other pages can open the assistant with a question already asked.
  useEffect(() => {
    const onAsk = (e: Event) => { setSeed((e as CustomEvent<string>).detail); setOpen(true) }
    window.addEventListener('af-ask', onAsk)
    return () => window.removeEventListener('af-ask', onAsk)
  }, [])
  useEffect(() => { api<{ enabled: boolean }>('/assistant').then((r) => setEnabled(r.enabled)).catch(() => setEnabled(false)) }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') { e.preventDefault(); setOpen((o) => !o) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Closing plays the slide-out before the panel leaves the page.
  const [leaving, setLeaving] = useState(false)
  const close = () => { setLeaving(true); window.setTimeout(() => { setOpen(false); setLeaving(false) }, 320) }
  // On wide screens the panel sits beside the page and the page makes room for it.
  useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('ai-docked', open && !leaving)
    return () => root.classList.remove('ai-docked')
  }, [open, leaving])
  return <>
    <button type="button" className="ai-trigger" onClick={() => (open ? close() : setOpen(true))} aria-label={t('المساعد الذكي (Ctrl+J)')} title={t('المساعد الذكي (Ctrl+J)')} aria-expanded={open}>
      <AiOrb size={26} /><span>{t('المساعد الذكي')}</span>
    </button>
    {!open && createPortal(<button type="button" className="ai-fab" onClick={() => setOpen(true)} aria-label="اسأل المساعد الذكي" title="اسأل المساعد الذكي"><AiOrb size={54} /></button>, document.body)}
    {open && createPortal(<AssistantPanel enabled={enabled} seed={seed} leaving={leaving} onSeeded={() => setSeed(null)} onClose={close} />, document.body)}
  </>
}

function AssistantPanel({ enabled, seed, leaving, onSeeded, onClose }: { enabled: boolean | null; seed: string | null; leaving: boolean; onSeeded(): void; onClose(): void }) {
  const me = useUser()
  const [messages, setMessages] = useState<Msg[]>(load)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => { keep(messages); end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [messages, busy])
  useEffect(() => { input.current?.focus() }, [])
  useEffect(() => { if (seed && enabled) { onSeeded(); void ask(seed) } }, [seed, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function ask(q: string) {
    const question = q.trim()
    if (!question || busy) return
    const next: Msg[] = [...messages.filter((m) => !m.error), { role: 'user', content: question }]
    setMessages(next); setText(''); setBusy(true)
    try {
      const r = await api<{ answer: string }>('/assistant', { method: 'POST', body: { messages: next.slice(-12).map(({ role, content }) => ({ role, content })) } })
      setMessages([...next, { role: 'assistant', content: r.answer }])
    } catch (e) {
      setMessages([...next, { role: 'assistant', content: e instanceof ApiError ? e.message : 'تعذّر الاتصال. تحقق من الإنترنت وحاول مرة أخرى.', error: true }])
    } finally { setBusy(false); input.current?.focus() }
  }

  const first = me.name.split(' ')[0]
  return (
    <>
    <div className="ai-layer" data-leaving={leaving || undefined} onMouseDown={onClose} />
    <aside className="ai-panel" data-leaving={leaving || undefined} role="dialog" aria-label={t('المساعد الذكي')}>
        <header className="ai-head">
          <AiOrb size={38} />
          <span className="ai-title"><b>{t('المساعد الذكي')}</b><small><i className={`ai-dot${enabled === false ? ' off' : ''}`} />{enabled === false ? 'غير مفعّل بعد' : 'يجيب من بيانات النظام وبحسب صلاحياتك'}</small></span>
          {messages.length > 0 && <button type="button" className="ai-icon" onClick={() => setMessages([])} aria-label={t('محادثة جديدة')} title={t('محادثة جديدة')}><RotateCcw size={16} /></button>}
          <button type="button" className="ai-icon" onClick={onClose} aria-label={t('إغلاق')} title="إغلاق (Esc)"><X size={18} /></button>
        </header>

        <div className="ai-body">
          {messages.length === 0 ? (
            <div className="ai-hello">
              <span className="ai-halo"><AiOrb size={92} look /></span>
              <h2>أهلاً {first}، أنا <em>مساعدك</em></h2>
              <p>اسألني عن الموظفين، أو الحضور والغياب، أو الإجازات، أو الرواتب، أو المهام، أو كيف تعمل أي شيء في النظام.</p>
              {enabled === false ? <p className="ai-off">المساعد غير مفعّل بعد. يفعّله مدير النظام بإضافة مفتاح Anthropic إلى إعدادات الخادم.</p> : (
                <div className="ai-chips">{suggestions(me).map(({ q, icon: Icon }, i) => (
                  <button key={q} type="button" style={{ animationDelay: `${120 + i * 60}ms` }} onClick={() => void ask(q)}><span><Icon size={15} /></span>{q}</button>
                ))}</div>
              )}
            </div>
          ) : (
            <div className="ai-thread">
              {messages.map((m, i) => (
                <div key={i} className="ai-msg" data-role={m.role} data-error={m.error || undefined}>
                  {m.role === 'assistant' && <AiOrb size={28} />}
                  <div className="ai-bubble">{m.role === 'assistant' ? <Markdown text={m.content} onNavigate={onClose} /> : m.content}</div>
                </div>
              ))}
              {busy && <div className="ai-msg" data-role="assistant"><AiOrb size={28} look /><div className="ai-bubble ai-typing"><i /><i /><i /><span>يبحث في بيانات النظام…</span></div></div>}
              <div ref={end} />
            </div>
          )}
        </div>

        <form className="ai-input" onSubmit={(e) => { e.preventDefault(); void ask(text) }}>
          <textarea ref={input} rows={1} value={text} maxLength={2000} placeholder="اسأل عن الحضور، الإجازات، الرواتب…" aria-label="سؤالك" disabled={enabled === false}
            onChange={(e) => { setText(e.target.value); e.target.style.height = 'auto'; e.target.style.height = `${Math.min(140, e.target.scrollHeight)}px` }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void ask(text) } }} />
          <button type="submit" className="ai-send" disabled={!text.trim() || busy || enabled === false} aria-label={t('إرسال')}><ArrowUp size={18} /></button>
        </form>
        <p className="ai-foot"><Lock size={11} /> يرى المساعد ما تسمح به صلاحياتك فقط. تحقق من الأرقام المهمة في صفحاتها.</p>
    </aside>
    </>
  )
}

/* ---------- a small Markdown reader: paragraphs, lists, tables, bold, links ---------- */

function inline(s: string, onNavigate: () => void): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`/g
  let last = 0, m: RegExpExecArray | null, k = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    if (m[1]) out.push(<b key={k++}>{m[1]}</b>)
    else if (m[2] && m[3]) out.push(m[3].startsWith('/') ? <Link key={k++} to={m[3]} onClick={onNavigate}>{m[2]}</Link> : <a key={k++} href={m[3]} target="_blank" rel="noreferrer">{m[2]}</a>)
    else if (m[4]) out.push(<code key={k++}>{m[4]}</code>)
    last = re.lastIndex
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}

function Markdown({ text, onNavigate }: { text: string; onNavigate: () => void }) {
  const lines = text.replace(/\r/g, '').split('\n')
  const blocks: ReactNode[] = []
  let i = 0, k = 0
  const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
  while (i < lines.length) {
    const l = lines[i]!
    if (!l.trim()) { i++; continue }
    if (/^\s*\|/.test(l) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      const head = cells(l); i += 2
      const rows: string[][] = []
      while (i < lines.length && /^\s*\|/.test(lines[i]!)) rows.push(cells(lines[i++]!))
      blocks.push(<div key={k++} className="ai-table"><table><thead><tr>{head.map((h, j) => <th key={j}>{inline(h, onNavigate)}</th>)}</tr></thead>
        <tbody>{rows.map((r, j) => <tr key={j}>{r.map((c, n) => <td key={n}>{inline(c, onNavigate)}</td>)}</tr>)}</tbody></table></div>)
      continue
    }
    if (/^#{1,4}\s/.test(l)) { blocks.push(<h4 key={k++}>{inline(l.replace(/^#+\s/, ''), onNavigate)}</h4>); i++; continue }
    if (/^\s*([-*•]|\d+[.)])\s/.test(l)) {
      const ordered = /^\s*\d/.test(l)
      const items: string[] = []
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s/.test(lines[i]!)) items.push(lines[i++]!.replace(/^\s*([-*•]|\d+[.)])\s/, ''))
      const List = ordered ? 'ol' : 'ul'
      blocks.push(<List key={k++}>{items.map((it, j) => <li key={j}>{inline(it, onNavigate)}</li>)}</List>)
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i]!.trim() && !/^\s*(\||[-*•]\s|\d+[.)]\s|#)/.test(lines[i]!)) para.push(lines[i++]!)
    if (!para.length) { para.push(lines[i++]!) }
    blocks.push(<p key={k++}>{para.map((p, j) => <Fragment key={j}>{j > 0 && <br />}{inline(p, onNavigate)}</Fragment>)}</p>)
  }
  return <>{blocks}</>
}

/** Opens the assistant and asks it this question. */
export const askAssistant = (q: string) => window.dispatchEvent(new CustomEvent('af-ask', { detail: q }))
