import { ArrowUpCircle, BadgeCheck, CheckCheck, ChevronLeft, ExternalLink, Inbox, Palmtree, ReceiptText, Wallet, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, ApiError } from '../../api/client'
import { useLoad } from '../../lib/useLoad'
import { Dialog } from '../../ui/Dialog'
import { ErrorBanner, Field } from '../../ui/Field'
import { NxAvatar, NxEmpty, type Hue } from '../../ui/nx'
import { Button } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'
import { when } from './lib'

type Type = 'leave' | 'request' | 'payslip_objection' | 'payroll_batch'
type Decision = 'approve' | 'reject' | 'escalate' | 'resolve'
type Item = { type: Type; id: number; title: string; employee: { id: number; name: string; branch?: string | null } | null; branch: { id: number; name: string } | null; created_at: string; summary: string | null; can: Decision[]; link: string | null }
type Reply = { items: Item[]; count: number }

const TYPES: Record<Type, { label: string; icon: ReactNode; hue: Hue }> = {
  leave: { label: 'إجازات وأذونات', icon: <Palmtree size={16} />, hue: 'sky' },
  request: { label: 'طلبات الموظفين', icon: <ReceiptText size={16} />, hue: 'violet' },
  payslip_objection: { label: 'ملاحظات على الرواتب', icon: <Wallet size={16} />, hue: 'amber' },
  payroll_batch: { label: 'دفعات الرواتب', icon: <Wallet size={16} />, hue: 'rose' },
}
const DECISION: Record<Decision, { label: string; icon: ReactNode; variant: 'primary' | 'secondary' | 'danger'; done: string }> = {
  approve: { label: 'اعتماد', icon: <BadgeCheck size={16} />, variant: 'primary', done: 'اعتُمد' },
  reject: { label: 'رفض', icon: <X size={16} />, variant: 'danger', done: 'رُفض' },
  escalate: { label: 'رفع للإدارة', icon: <ArrowUpCircle size={16} />, variant: 'secondary', done: 'رُفع للإدارة' },
  resolve: { label: 'تمت المعالجة', icon: <CheckCheck size={16} />, variant: 'primary', done: 'عُلّم كمعالَج' },
}

/** Tells the menu badge to refresh after a decision. */
export const approvalsChanged = () => window.dispatchEvent(new Event('af:approvals'))

/** The count of what waits for my decision, for the menu badge: every minute and after each decision. */
export function useApprovalsCount(enabled: boolean) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const load = () => api<Reply>('/approvals').then((r) => { if (alive) setCount(r.count) }).catch(() => undefined)
    void load()
    const timer = window.setInterval(load, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') void load() }
    window.addEventListener('af:approvals', load)
    document.addEventListener('visibilitychange', onVisible)
    return () => { alive = false; window.clearInterval(timer); window.removeEventListener('af:approvals', load); document.removeEventListener('visibilitychange', onVisible) }
  }, [enabled])
  return count
}

/** The incoming requests, clearly: who, what, since when, and the decision right on the row. Rejecting asks for the reason. */
export function Incoming({ onCount }: { onCount?(n: number): void }) {
  const toast = useToast()
  const { data, error, loading, setData } = useLoad<Reply>('/approvals')
  const [params] = useSearchParams()
  const focus = params.get('open')
  const [type, setType] = useState<Type | 'all'>('all')
  const [busy, setBusy] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<Item | null>(null)
  const items = data?.items ?? []
  const shown = type === 'all' ? items : items.filter((i) => i.type === type)
  const present = (Object.keys(TYPES) as Type[]).filter((k) => items.some((i) => i.type === k))
  const focused = useRef<HTMLLIElement>(null)
  useEffect(() => { if (data) onCount?.(data.count) }, [data, onCount])
  useEffect(() => { if (data && focus) focused.current?.scrollIntoView({ block: 'center' }) }, [data, focus])

  const drop = (item: Item) => setData((d) => d && ({ items: d.items.filter((x) => !(x.type === item.type && x.id === item.id)), count: Math.max(0, d.count - 1) }))
  async function decide(item: Item, decision: Decision, note: string | null = null) {
    const key = `${item.type}-${item.id}`
    setBusy(key)
    try {
      await api(`/approvals/${item.type}/${item.id}`, { method: 'POST', body: { decision, note } })
      drop(item); approvalsChanged(); setRejecting(null)
      toast(`${DECISION[decision].done}: ${item.title}${item.employee ? ` · ${item.employee.name}` : ''}`)
    } catch (e) {
      toast(e instanceof ApiError ? (e.status === 403 ? 'لا تملك صلاحية هذا القرار.' : Object.values(e.fields)[0] ?? e.message) : 'تعذّر حفظ القرار.', 'danger')
    } finally { setBusy(null) }
  }

  return (
    <div className="iq">
      {present.length > 1 && <div className="iq-filters" role="radiogroup" aria-label="نوع الطلب">
        <button type="button" role="radio" aria-checked={type === 'all'} onClick={() => setType('all')}>الكل <small className="num">{items.length}</small></button>
        {present.map((k) => <button key={k} type="button" role="radio" aria-checked={type === k} data-hue={TYPES[k].hue} onClick={() => setType(k)}>{TYPES[k].icon}{TYPES[k].label} <small className="num">{items.filter((i) => i.type === k).length}</small></button>)}
      </div>}
      <ErrorBanner text={error} />
      {loading && !data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" />
        : shown.length === 0 ? <NxEmpty icon={<Inbox size={24} />} title="لا طلبات واردة" text="تظهر هنا طلبات الموظفين حين تصل، ويصلك إشعار بكل طلب جديد." />
        : <ul className="iq-list">
          {shown.map((i) => {
            const t = TYPES[i.type]
            const key = `${i.type}-${i.id}`
            const who = i.employee?.name ?? (i.branch ? `فرع ${i.branch.name}` : '')
            return <li key={key} ref={key === focus ? focused : undefined} className="iq-row" data-hue={t.hue} data-focus={key === focus || undefined}>
              <span className="iq-ico">{t.icon}</span>
              <div className="iq-main">
                <div className="iq-top">
                  {i.employee && <NxAvatar name={i.employee.name} size={26} />}
                  <b className="iq-who">{who}</b>
                  {i.employee && (i.employee.branch ?? i.branch?.name) && <small className="iq-branch">{i.employee.branch ?? i.branch?.name}</small>}
                  <small className="iq-when">{when(i.created_at)}</small>
                </div>
                <h3>{i.title}</h3>
                {i.summary && <p>{i.summary}</p>}
              </div>
              <div className="iq-acts">
                {i.can.filter((d) => d !== 'reject').map((d) => (
                  <Button key={d} variant={d === 'escalate' ? 'secondary' : 'primary'} className="sm" icon={DECISION[d].icon} busy={busy === key} disabled={!!busy}
                    onClick={() => void decide(i, d)}>{DECISION[d].label}</Button>
                ))}
                {i.can.includes('reject') && <Button variant="ghost" className="sm iq-reject" icon={<X size={16} />} disabled={!!busy} onClick={() => setRejecting(i)}>رفض</Button>}
                {i.link && <Link className="iq-open" to={i.link} title="فتح مكان التنفيذ"><ExternalLink size={15} aria-hidden="true" /> فتح</Link>}
              </div>
            </li>
          })}
        </ul>}
      {rejecting && <RejectDialog item={rejecting} busy={busy !== null} onClose={() => setRejecting(null)} onReject={(note) => void decide(rejecting, 'reject', note)} />}
    </div>
  )
}

function RejectDialog({ item, busy, onClose, onReject }: { item: Item; busy: boolean; onClose(): void; onReject(note: string | null): void }) {
  const [note, setNote] = useState('')
  return (
    <Dialog open onClose={() => !busy && onClose()} title={`رفض: ${item.title}`} subtitle={item.employee?.name} icon={<X size={20} />}
      footer={<><Button onClick={onClose} disabled={busy}>إلغاء</Button><Button variant="danger" busy={busy} onClick={() => onReject(note.trim() || null)}>تأكيد الرفض</Button></>}>
      <Field label="سبب الرفض (يصل لصاحب الطلب)">{(id) => <textarea id={id} className="input" rows={3} maxLength={500} autoFocus value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
    </Dialog>
  )
}

/** The dashboard card: how many requests wait, the oldest few, each one opening the requests page at it. */
export function IncomingCard() {
  const { data } = useLoad<Reply>('/approvals')
  if (!data) return null
  const items = data.items.slice(0, 4)
  return (
    <section className="ap-card" data-empty={data.count === 0 || undefined} aria-label="الطلبات الواردة">
      <header>
        <span className="ap-card-ico"><Inbox size={20} aria-hidden="true" /></span>
        <span><b>الطلبات الواردة</b><small>{data.count ? <><span className="num">{data.count}</span> طلب ينتظر قرارك</> : 'لا شيء ينتظر قرارك الآن'}</small></span>
        <Link className="ap-card-all" to="/requests">كل الطلبات <ChevronLeft size={14} aria-hidden="true" /></Link>
      </header>
      {items.length > 0 && <ul>
        {items.map((i) => <li key={`${i.type}-${i.id}`}>
          <Link to={`/requests?open=${i.type}-${i.id}`} data-hue={TYPES[i.type].hue}>
            <span className="ap-card-t">{TYPES[i.type].icon}</span>
            <span className="ap-card-m"><b>{i.title}</b><small>{i.employee?.name ?? (i.branch ? `فرع ${i.branch.name}` : '')} · {when(i.created_at)}</small></span>
            <ChevronLeft size={15} className="ap-card-go" aria-hidden="true" />
          </Link>
        </li>)}
      </ul>}
    </section>
  )
}
