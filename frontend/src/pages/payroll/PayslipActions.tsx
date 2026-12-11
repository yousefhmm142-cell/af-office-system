import { CheckCheck, MessageSquareWarning } from 'lucide-react'
import { useState } from 'react'
import { api, ApiError } from '../../api/client'
import { Dialog } from '../../ui/Dialog'
import { ErrorBanner, Field } from '../../ui/Field'
import { Button } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'
import { when } from '../self/lib'
import type { Item } from './lib'

/** Under each of my payslips: «أقر باستلام الكشف», «لدي ملاحظة», and where each stands. */
export function PayslipActions({ item, onChange }: { item: Item; onChange(item: Item): void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [noting, setNoting] = useState(false)
  const objection = item.objection

  async function acknowledge() {
    setBusy(true)
    try {
      const { item: next } = await api<{ item: Item }>(`/payroll/mine/${item.id}/acknowledge`, { method: 'POST' })
      onChange(next)
      toast('سُجّل إقرارك باستلام الكشف')
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'تعذّر تسجيل الإقرار.', 'danger')
    } finally { setBusy(false) }
  }

  return (
    <div className="ps-acts">
      {item.acknowledged_at
        ? <span className="nx-chip nx-chip-dot" data-hue="mint"><CheckCheck size={14} aria-hidden="true" /> أقررت باستلامه · {when(item.acknowledged_at)}</span>
        : <Button variant="primary" icon={<CheckCheck size={16} />} busy={busy} onClick={() => void acknowledge()}>أقر باستلام الكشف</Button>}
      {!objection && <Button icon={<MessageSquareWarning size={16} />} onClick={() => setNoting(true)}>لدي ملاحظة</Button>}
      {objection && <div className="ps-objection" data-open={objection.status !== 'resolved' || undefined}>
        <b>{objection.status === 'resolved' ? 'عولجت ملاحظتك' : 'ملاحظتك قيد المعالجة'}</b>
        <p>«{objection.note}» <small>· {when(objection.at)}</small></p>
        {objection.reply && <p className="ps-reply">الرد: {objection.reply}</p>}
      </div>}
      {noting && <ObjectionDialog item={item} onClose={() => setNoting(false)} onSaved={(next) => { setNoting(false); onChange(next); toast('أُرسلت ملاحظتك إلى المحاسب') }} />}
    </div>
  )
}

function ObjectionDialog({ item, onClose, onSaved }: { item: Item; onClose(): void; onSaved(item: Item): void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function send() {
    if (!note.trim()) { setError('اكتب ملاحظتك أولاً.'); return }
    setBusy(true); setError(null)
    try {
      const { item: next } = await api<{ item: Item }>(`/payroll/mine/${item.id}/objection`, { method: 'POST', body: { note: note.trim() } })
      onSaved(next)
    } catch (e) {
      setError(e instanceof ApiError ? Object.values(e.fields)[0] ?? e.message : 'تعذّر الإرسال.')
    } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={() => !busy && onClose()} title="ملاحظة على كشف الراتب" subtitle="تصل إلى المحاسب ليراجعها ويرد عليك" icon={<MessageSquareWarning size={20} />}
      footer={<><Button onClick={onClose} disabled={busy}>إلغاء</Button><Button variant="primary" busy={busy} onClick={() => void send()}>إرسال الملاحظة</Button></>}>
      <Field label="ما ملاحظتك؟">{(id) => <textarea id={id} className="input" rows={4} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="مثال: لم يُحسب العمل الإضافي يوم 12" />}</Field>
      <ErrorBanner text={error} />
    </Dialog>
  )
}

/** For the accountant, in the batch: the employees' open notes, each with «تمت المعالجة». */
export function BatchObjections({ items, onChange }: { items: Item[]; onChange(item: Item): void }) {
  const toast = useToast()
  const [resolving, setResolving] = useState<Item | null>(null)
  const [reply, setReply] = useState('')
  const [busy, setBusy] = useState(false)
  const notes = items.filter((i) => i.objection)
  if (!notes.length) return null
  const open = notes.filter((i) => i.objection!.status !== 'resolved')

  async function resolve() {
    if (!resolving) return
    setBusy(true)
    try {
      const { item } = await api<{ item: Item }>(`/payroll/items/${resolving.id}/objection/resolve`, { method: 'POST', body: { note: reply.trim() || null } })
      onChange(item)
      setResolving(null)
      toast('عُلّمت الملاحظة كمعالجة')
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'تعذّر الحفظ.', 'danger')
    } finally { setBusy(false) }
  }

  return (
    <section className="card glass ps-objs no-print">
      <div className="card-h"><span className="ico-round"><MessageSquareWarning size={16} /></span><h2>ملاحظات الموظفين على الكشف</h2><span className="meta">{open.length} مفتوحة من {notes.length}</span></div>
      <ul>{notes.map((i) => <li key={i.id} data-open={i.objection!.status !== 'resolved' || undefined}>
        <span><b>{i.user?.name}</b><small>«{i.objection!.note}» · {when(i.objection!.at)}</small>{i.objection!.reply && <small>الرد: {i.objection!.reply}</small>}</span>
        {i.objection!.status === 'resolved'
          ? <span className="nx-chip nx-chip-dot" data-hue="mint">عولجت</span>
          : <Button onClick={() => { setResolving(i); setReply('') }}>تمت المعالجة</Button>}
      </li>)}</ul>
      {resolving && <Dialog open onClose={() => !busy && setResolving(null)} title="تمت معالجة الملاحظة" subtitle={resolving.user?.name ?? ''}
        footer={<><Button onClick={() => setResolving(null)} disabled={busy}>إلغاء</Button><Button variant="primary" busy={busy} onClick={() => void resolve()}>حفظ</Button></>}>
        <p className="eh-muted">«{resolving.objection?.note}»</p>
        <Field label="ردّك على الموظف (اختياري)">{(id) => <textarea id={id} className="input" rows={3} maxLength={500} value={reply} onChange={(e) => setReply(e.target.value)} />}</Field>
      </Dialog>}
    </section>
  )
}
