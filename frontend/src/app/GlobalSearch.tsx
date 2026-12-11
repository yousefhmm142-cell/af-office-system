import { Building2, CornerDownLeft, FileText, Hash, Mail, Search, Stamp, UserRound, Users, X } from 'lucide-react'
import { t } from '../lib/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api/client'
import { fold } from '../pages/tasks/subscribers'
import { can, useUser } from './auth'
import { navFor } from './nav'

interface Hit { key: string; group: 'pages' | 'tasks' | 'subscribers' | 'seals' | 'people' | 'branches' | 'messages'; title: string; hint?: string; to: string }
/** GET /api/search?q= — up to 6 of each. Optional until the server has it. */
interface General {
  employees?: Array<{ id: number; name: string; title?: string | null; branch?: string | null }>
  branches?: Array<{ id: number; name: string }>
  tasks?: Array<{ id: number; number?: number; title?: string | null; type?: string | null; branch?: string | null }>
  messages?: Array<{ id: number; subject?: string | null; from?: string | null }>
}
interface Remote {
  tasks: Array<{ id: number; number: number; type: string | null; branch: string | null; hint: string }>
  subscribers: Array<{ n: string; a: string | null; b: string | null; p: string | null }>
  people: Array<{ id: number; name: string; title: string | null }>
}

const GROUPS: Array<{ key: Hit['group']; label: string }> = [
  { key: 'pages', label: t('صفحات') },
  { key: 'tasks', label: t('مهام') },
  { key: 'subscribers', label: t('مشتركون') },
  { key: 'seals', label: t('أختام') },
  { key: 'people', label: t('موظفون') },
  { key: 'branches', label: t('فروع') },
  { key: 'messages', label: t('مراسلات') },
]
const ICON = { pages: FileText, tasks: Hash, subscribers: UserRound, seals: Stamp, people: Users, branches: Building2, messages: Mail } as const
const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))

/** Opens the search window from anywhere (a button, the «المزيد» page). */
export const openSearch = () => window.dispatchEvent(new Event('af:search'))

export function SearchButton({ className }: { className?: string }) {
  return (
    <button type="button" className={`search-btn${className ? ` ${className}` : ''}`} onClick={openSearch} aria-label={t('بحث (Ctrl+K)')} title={t('بحث (Ctrl+K)')}>
      <Search size={20} aria-hidden="true" />
    </button>
  )
}

/** The search window, mounted once in the shell: Ctrl+K, «/» outside a text box, or openSearch(). */
export function GlobalSearch() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K' || e.code === 'KeyK')) { e.preventDefault(); setOpen(true) }
      else if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); setOpen(true) }
    }
    const onOpen = () => setOpen(true)
    document.addEventListener('keydown', onKey)
    window.addEventListener('af:search', onOpen)
    return () => { document.removeEventListener('keydown', onKey); window.removeEventListener('af:search', onOpen) }
  }, [])
  return open ? <SearchWindow onClose={() => setOpen(false)} /> : null
}

function SearchWindow({ onClose }: { onClose(): void }) {
  const me = useUser()
  const navigate = useNavigate()
  const ref = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [remote, setRemote] = useState<{ q: string; data: Remote } | null>(null)
  const [general, setGeneral] = useState<{ q: string; data: General } | null>(null)
  const tasks = can(me, 'tasks.view') || can(me, 'tasks.manage')
  const seals = can(me, 'seals.manage') && !!me.modules?.includes('seals')
  const term = latin(query).trim()

  useEffect(() => {
    if (!term) return
    let alive = true
    const t = window.setTimeout(() => {
      api<Remote>(`/shell/search?q=${encodeURIComponent(term)}`).then((data) => { if (alive) setRemote({ q: term, data }) }).catch(() => { if (alive) setRemote({ q: term, data: { tasks: [], subscribers: [], people: [] } }) })
      // The general search (employees, branches, tasks, messages); quietly absent until the server answers it.
      api<General>(`/search?q=${encodeURIComponent(term)}`).then((data) => { if (alive) setGeneral({ q: term, data }) }).catch(() => { if (alive) setGeneral({ q: term, data: {} }) })
    }, 250)
    return () => { alive = false; window.clearTimeout(t) }
  }, [term])

  const hits = useMemo(() => {
    const q = fold(term)
    const pageList = [...navFor(me), { to: '/guide', label: t('دليل الاستخدام') }]
    // Nothing typed yet: every page this person can open, ready for the arrows.
    if (!q) return pageList.map((p): Hit => ({ key: `p:${p.to}`, group: 'pages', title: p.label, to: p.to }))
    const words = q.split(' ')
    const has = (text: string) => { const t = fold(text); return words.every((w) => t.includes(w)) }
    const out: Hit[] = []
    for (const p of pageList.filter((p) => has(p.label)).slice(0, 6)) out.push({ key: `p:${p.to}`, group: 'pages', title: p.label, to: p.to })
    const r = remote?.q === term ? remote.data : null
    for (const t of r?.tasks ?? []) out.push({ key: `t:${t.id}`, group: 'tasks', title: `#${t.number} · ${t.type ?? 'مهمة'}`, hint: [t.branch, t.hint].filter(Boolean).join(' · '), to: `/tasks?open=${t.id}` })
    for (const s of r?.subscribers ?? []) out.push({ key: `s:${s.n}:${s.b}`, group: 'subscribers', title: s.n, hint: [s.a, s.b && `طبلون ${s.b}`].filter(Boolean).join(' · '), to: `/subscriber?${new URLSearchParams({ name: s.n, ...(s.b ? { board: s.b } : {}), ...(s.p ? { phone: s.p } : {}) })}` })
    const num = /^#?\s*(\d+)$/.exec(term)?.[1]
    if (seals && num && num.length >= 5) out.push({ key: `seal:${num}`, group: 'seals', title: `الختم ${num}`, hint: 'ابحث عنه في سجل الأختام', to: `/seals/log?q=${num}` })
    const g = general?.q === term ? general.data : null
    const seen = new Set(out.map((h) => h.key))
    const add = (h: Hit) => { if (!seen.has(h.key)) { seen.add(h.key); out.push(h) } }
    for (const t of (g?.tasks ?? []).slice(0, 6)) add({ key: `t:${t.id}`, group: 'tasks', title: `#${t.number ?? t.id} · ${t.title ?? t.type ?? 'مهمة'}`, hint: t.branch ?? undefined, to: `/tasks?open=${t.id}` })
    for (const p of r?.people ?? []) add({ key: `e:${p.id}`, group: 'people', title: p.name, hint: p.title ?? undefined, to: p.id === me.id ? '/me' : `/employees/${p.id}` })
    for (const p of (g?.employees ?? []).slice(0, 6)) add({ key: `e:${p.id}`, group: 'people', title: p.name, hint: [p.title, p.branch].filter(Boolean).join(' · ') || undefined, to: p.id === me.id ? '/me' : `/employees/${p.id}` })
    for (const b of (g?.branches ?? []).slice(0, 6)) add({ key: `b:${b.id}`, group: 'branches', title: b.name, to: `/branches/${b.id}` })
    for (const m of (g?.messages ?? []).slice(0, 6)) add({ key: `m:${m.id}`, group: 'messages', title: m.subject || 'رسالة', hint: m.from ?? undefined, to: `/messages/${m.id}` })
    return out
  }, [term, remote, general, me, seals])

  useEffect(() => { ref.current?.showModal(); input.current?.focus() }, [])
  useEffect(() => setActive(0), [query])
  useEffect(() => { document.getElementById(`gs-${active}`)?.scrollIntoView({ block: 'nearest' }) }, [active])

  function go(h: Hit | undefined) {
    if (!h) return
    onClose()
    navigate(h.to)
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.max(0, Math.min(hits.length - 1, i + 1))) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); go(hits[active] ?? hits[0]) }
  }

  const waiting = !!term && remote?.q !== term
  let n = -1
  return (
    <dialog ref={ref} className="gsearch" aria-label={t('بحث شامل')} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="gs-panel">
        <div className="gs-field">
          <Search size={22} aria-hidden="true" />
          <input ref={input} type="search" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown}
            placeholder={tasks ? t('صفحة، رقم مهمة، اسم مشترك، رقم ختم…') : t('اسم الصفحة أو اسم موظف…')} aria-label={t('بحث')}
            role="combobox" aria-expanded={hits.length > 0} aria-controls="gs-results" aria-activedescendant={hits.length ? `gs-${active}` : undefined} autoComplete="off" />
          <button type="button" className="icon-btn" aria-label={t('إغلاق')} onClick={onClose}><X size={18} /></button>
        </div>
        <div className="gs-results" id="gs-results" role="listbox">
          {GROUPS.map((g) => {
            const list = hits.filter((h) => h.group === g.key)
            if (!list.length) return null
            return (
              <div key={g.key} role="group" aria-label={g.label}>
                <p className="gs-group">{g.label}</p>
                {list.map((h) => {
                  n++
                  const i = n
                  const Icon = ICON[h.group]
                  return (
                    <button key={h.key} id={`gs-${i}`} type="button" role="option" aria-selected={i === active} className="gs-hit" onMouseMove={() => setActive(i)} onClick={() => go(h)}>
                      <Icon size={17} aria-hidden="true" />
                      <span className="gs-text"><b>{h.title}</b>{h.hint && <small>{h.hint}</small>}</span>
                      {i === active && <CornerDownLeft size={15} aria-hidden="true" className="gs-enter" />}
                    </button>
                  )
                })}
              </div>
            )
          })}
          {term && !hits.length && !waiting && <p className="gs-empty">لا توجد نتائج لـ«{term}».</p>}
          {term && !hits.length && waiting && <p className="gs-empty">{t('جارٍ البحث…')}</p>}
          {!term && <p className="gs-empty">{tasks ? t('أو اكتب اسم صفحة، أو رقم مهمة (35)، أو اسم مشترك، أو رقم ختم، أو اسم موظف أو فرع.') : t('أو اكتب اسم صفحة، أو اسم موظف أو فرع.')}</p>}
        </div>
        <p className="gs-foot"><kbd>↑</kbd><kbd>↓</kbd> للتنقل · <kbd>Enter</kbd> للفتح · <kbd>Esc</kbd> {t('للإغلاق')}</p>
      </div>
    </dialog>
  )
}
