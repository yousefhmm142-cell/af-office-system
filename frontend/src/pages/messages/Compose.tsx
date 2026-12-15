import { CalendarDays, Clock, FileText, ImageIcon, Paperclip, Search, Send, UploadCloud, Users, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, ApiError } from '../../api/client'
import { useLoad } from '../../lib/useLoad'
import { Dialog } from '../../ui/Dialog'
import { ErrorBanner } from '../../ui/Field'
import { Avatar, Button } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'
import { type Full, type Group, type Kind, type Recipient } from './lib'

export interface Draft {
  kind: Kind
  /** A circular: addressed to every employee from the start. */
  everyone?: boolean
  to?: Array<{ id: number; name: string }>
  subject?: string
  body?: string
  replyTo?: number
  forwardOf?: Full
}

const MAX_FILES = 10

function size(n: number) {
  return n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} ك.ب` : `${(n / 1024 / 1024).toFixed(1)} م.ب`
}

/** Writing a message: To → Subject → Message → Files → Send. */
export function Compose({ draft, onClose, onSent }: { draft: Draft; onClose(): void; onSent(): void }) {
  const toast = useToast()
  const { data } = useLoad<{ people: Recipient[]; groups: Group[] }>('/messages/recipients')
  const [to, setTo] = useState(draft.to ?? [])
  const [groups, setGroups] = useState<Group[]>([])
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  useEffect(() => { if (draft.everyone && data && groups.length === 0) { const all = data.groups.find((g) => g.type === 'all'); if (all) setGroups([all]) } }, [data]) // eslint-disable-line react-hooks/exhaustive-deps
  const [subject, setSubject] = useState(draft.subject ?? (draft.kind === 'circular' ? 'تعميم' : ''))
  const [body, setBody] = useState(draft.body ?? '')
  const [files, setFiles] = useState<File[]>([])
  const [drag, setDrag] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const people = data?.people ?? []
  const suggestions = useMemo(() => {
    const s = q.trim()
    return people.filter((p) => !to.some((t) => t.id === p.id) && (!s || p.name.includes(s))).slice(0, s ? 30 : 8)
  }, [people, q, to])
  const groupHits = (data?.groups ?? []).filter((g) => !groups.includes(g) && (!q || g.name.includes(q))).slice(0, 6)

  const title = draft.forwardOf ? 'تحويل رسالة' : draft.replyTo ? 'رد' : draft.kind === 'circular' ? 'تعميم جديد' : 'رسالة جديدة'
  const kind: Kind = draft.kind === 'leave_request' || draft.kind === 'permission_request' ? 'message' : draft.kind

  function addFiles(list: FileList | null) {
    if (!list) return
    const picked = Array.from(list)
    setFiles((cur) => [...cur, ...picked].slice(0, MAX_FILES))
  }

  async function send() {
    setBusy(true); setError(null)
    const form = new FormData()
    to.forEach((t) => form.append('to[]', String(t.id)))
    groups.forEach((g, i) => { form.append(`groups[${i}][type]`, g.type); if (g.id) form.append(`groups[${i}][id]`, String(g.id)) })
    form.append('subject', subject.trim())
    form.append('body', body.trim())
    form.append('kind', kind)
    if (draft.replyTo) form.append('reply_to', String(draft.replyTo))
    if (draft.forwardOf) form.append('forward_of', String(draft.forwardOf.id))
    files.forEach((f) => form.append('files[]', f))
    try {
      await api('/messages', { method: 'POST', body: form })
      toast('أُرسلت الرسالة')
      onSent()
    } catch (e) {
      setError(e instanceof ApiError ? (Object.values(e.fields)[0] ?? e.message) : 'تعذّر الإرسال.')
    } finally { setBusy(false) }
  }

  const hasTo = to.length > 0 || groups.length > 0
  const ready = hasTo && subject.trim() && body.trim()

  return (
    <Dialog open onClose={onClose} title={title} icon={<Send size={20} />} className="af-compose mc"
      footer={<>
        <span className="mc-foot-hint">{files.length > 0 ? `${files.length} مرفق` : 'بلا مرفقات'}</span>
        <Button onClick={onClose}>إلغاء</Button>
        <Button variant="send" size="lg" icon={<Send size={18} />} busy={busy} disabled={!ready} onClick={() => void send()}>إرسال</Button>
      </>}>
      <div className="mc-form">
        <section className="mc-step">
          <span className="mc-n">1</span>
          <div className="mc-main">
            <label className="mc-label" htmlFor="mc-to">إلى</label>
            <div className={`mc-to${open ? ' focus' : ''}`} onClick={() => document.getElementById('mc-to')?.focus()}>
              {to.map((t) => <span key={t.id} className="mc-chip"><Avatar name={t.name} size={22} />{t.name}<button type="button" aria-label={`إزالة ${t.name}`} onClick={() => setTo(to.filter((x) => x.id !== t.id))}><X size={13} /></button></span>)}
              {groups.map((g) => <span key={`${g.type}${g.id}`} className="mc-chip group"><Users size={15} />{g.name}<button type="button" aria-label={`إزالة ${g.name}`} onClick={() => setGroups(groups.filter((x) => x !== g))}><X size={13} /></button></span>)}
              <span className="mc-to-in">
                {!hasTo && <Search size={16} />}
                <input id="mc-to" value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
                  placeholder={hasTo ? 'أضف مستلماً آخر…' : 'ابحث باسم موظف أو مجموعة…'} autoComplete="off" />
              </span>
            </div>
            {(open || (!hasTo && !draft.replyTo)) && (suggestions.length > 0 || groupHits.length > 0) && (
              <div className="mc-suggest" role="listbox">
                {groupHits.map((g) => (
                  <button key={`${g.type}${g.id}`} type="button" className="mc-row" onMouseDown={(e) => e.preventDefault()} onClick={() => { setGroups([...groups, g]); setQ('') }}>
                    <span className="mc-gico"><Users size={16} /></span><span><b>{g.name}</b><small>مجموعة</small></span>
                  </button>
                ))}
                {suggestions.map((p) => (
                  <button key={p.id} type="button" className="mc-row" onMouseDown={(e) => e.preventDefault()} onClick={() => { setTo([...to, p]); setQ('') }}>
                    <Avatar name={p.name} size={30} /><span><b>{p.name}</b><small>{[p.job_title ?? p.role, p.branch].filter(Boolean).join(' · ')}</small></span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="mc-step">
          <span className="mc-n">2</span>
          <div className="mc-main">
            <label className="mc-label" htmlFor="mc-subject">الموضوع</label>
            <input id="mc-subject" className="mc-input mc-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="عنوان قصير وواضح" maxLength={200} />
          </div>
        </section>

        <section className="mc-step">
          <span className="mc-n">3</span>
          <div className="mc-main">
            <label className="mc-label" htmlFor="mc-body">الرسالة</label>
            <textarea id="mc-body" className="mc-input mc-body" rows={7} value={body} onChange={(e) => setBody(e.target.value)} placeholder="اكتب رسالتك هنا…" />
            {draft.forwardOf && <div className="af-quote"><small>الرسالة المحوّلة من {draft.forwardOf.sender?.label ?? draft.forwardOf.sender?.name}:</small><b>{draft.forwardOf.subject}</b><p>{draft.forwardOf.body.slice(0, 300)}</p></div>}
          </div>
        </section>

        <section className="mc-step">
          <span className="mc-n">4</span>
          <div className="mc-main">
            <span className="mc-label">المرفقات <small>(اختياري، حتى {MAX_FILES} ملفات)</small></span>
            <div className={`mc-drop${drag ? ' over' : ''}`} role="button" tabIndex={0}
              onClick={() => fileRef.current?.click()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click() } }}
              onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files) }}>
              <UploadCloud size={26} />
              <b>اسحب الملفات إلى هنا أو اضغط للاختيار</b>
              <small>صور، PDF، Word، Excel</small>
            </div>
            <input ref={fileRef} type="file" hidden multiple accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx" onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
            {files.length > 0 && (
              <ul className="mc-files">
                {files.map((f, i) => (
                  <li key={i}>
                    <span className="mc-fico">{f.type.startsWith('image/') ? <ImageIcon size={16} /> : f.type === 'application/pdf' ? <FileText size={16} /> : <Paperclip size={16} />}</span>
                    <span className="mc-fname"><b>{f.name}</b><small className="num">{size(f.size)}</small></span>
                    <button type="button" aria-label={`إزالة ${f.name}`} onClick={() => setFiles(files.filter((_, k) => k !== i))}><X size={14} /></button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
        <ErrorBanner text={error} />
      </div>
    </Dialog>
  )
}

export function KindIcon({ kind }: { kind: Kind }) {
  return kind === 'leave_request' ? <CalendarDays size={16} /> : kind === 'permission_request' ? <Clock size={16} /> : null
}
