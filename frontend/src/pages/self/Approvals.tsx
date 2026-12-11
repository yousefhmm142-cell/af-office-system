import { ArrowUpCircle, BadgeCheck, CheckCheck, ChevronLeft, Inbox, Palmtree, ReceiptText, Wallet, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { api, ApiError } from '../../api/client'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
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

/** «صندوق الاعتماد»: everything waiting for my decision, in one place. */
export function Approvals() {
  useDocumentTitle('صندوق الاعتماد')
  const toast = useToast()
  const { data, error, loading, setData } = useLoad<Reply>('/approvals')
  const [type, setType] = useState<Type | 'all'>('all')
  const [deciding, setDeciding] = useState<{ item: Item; decision: Decision } | null>(null)
  const items = data?.items ?? []
  const shown = type === 'all' ? items : items.filter((i) => i.type === type)
  const present = (Object.keys(TYPES) as Type[]).filter((k) => items.some((i) => i.type === k))

  return (
    <div className="nx ap">
      <header className="rq-head"><h1>صندوق الاعتماد</h1><p>كل ما ينتظر قرارك في مكان واحد. اعتمد أو ارفض، مع ملاحظة إن أردت.</p></header>
      {present.length > 1 && <div className="ap-filters" role="radiogroup" aria-label="نوع الطلب">
        <button type="button" role="radio" aria-checked={type === 'all'} onClick={() => setType('all')}>الكل <small className="num">{items.length}</small></button>
        {present.map((k) => <button key={k} type="button" role="radio" aria-checked={type === k} data-hue={TYPES[k].hue} onClick={() => setType(k)}>{TYPES[k].icon}{TYPES[k].label} <small className="num">{items.filter((i) => i.type === k).length}</small></button>)}
      </div>}
      <ErrorBanner text={error} />
      {loading && !data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" />
        : shown.length === 0 ? <NxEmpty icon={<Inbox size={24} />} title="لا شيء ينتظر قرارك" text="تظهر هنا الطلبات والدفعات حين تصل." />
        : <ul className="ap-list">
          {shown.map((i) => {
            const t = TYPES[i.type]
            return <li key={`${i.type}-${i.id}`} className="ap-item" data-hue={t.hue}>
              <span className="ap-type">{t.icon}{t.label}</span>
              <div className="ap-body">
                {i.employee ? <span className="ap-who"><NxAvatar name={i.employee.name} size={34} /><span><b>{i.employee.name}</b><small>{i.employee.branch ?? i.branch?.name ?? ''}</small></span></span>
                  : i.branch && <span className="ap-who"><span><b>فرع {i.branch.name}</b></span></span>}
                <h3>{i.title}</h3>
                {i.summary && <p>{i.summary}</p>}
                <small className="ap-when">وصل {when(i.created_at)}</small>
              </div>
              <div className="ap-acts">
                {i.can.map((d) => <Button key={d} variant={DECISION[d].variant} icon={DECISION[d].icon} onClick={() => setDeciding({ item: i, decision: d })}>{DECISION[d].label}</Button>)}
                {i.link && <Link className="ap-open" to={i.link}>فتح <ChevronLeft size={14} aria-hidden="true" /></Link>}
              </div>
            </li>
          })}
        </ul>}
      {deciding && <DecideDialog {...deciding} onClose={() => setDeciding(null)} onDone={() => {
        const { item, decision } = deciding
        setDeciding(null)
        setData((d) => d && ({ items: d.items.filter((x) => !(x.type === item.type && x.id === item.id)), count: Math.max(0, d.count - 1) }))
        approvalsChanged()
        toast(`${DECISION[decision].done}: ${item.title}`)
      }} onError={(m) => toast(m, 'danger')} />}
    </div>
  )
}

function DecideDialog({ item, decision, onClose, onDone, onError }: { item: Item; decision: Decision; onClose(): void; onDone(): void; onError(m: string): void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const d = DECISION[decision]
  async function go() {
    setBusy(true); setError(null)
    try {
      await api(`/approvals/${item.type}/${item.id}`, { method: 'POST', body: { decision, note: note.trim() || null } })
      onDone()
    } catch (e) {
      const m = e instanceof ApiError ? (e.status === 403 ? 'لا تملك صلاحية هذا القرار.' : Object.values(e.fields)[0] ?? e.message) : 'تعذّر حفظ القرار.'
      setError(m)
      if (!(e instanceof ApiError)) onError(m)
    } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={() => !busy && onClose()} title={`${d.label}: ${item.title}`} subtitle={item.employee?.name ?? (item.branch ? `فرع ${item.branch.name}` : undefined)} icon={d.icon}
      footer={<><Button onClick={onClose} disabled={busy}>إلغاء</Button><Button variant={d.variant} busy={busy} onClick={() => void go()}>تأكيد {d.label}</Button></>}>
      {item.summary && <p className="eh-muted">{item.summary}</p>}
      <Field label={decision === 'reject' ? 'سبب الرفض (يصل لصاحب الطلب)' : 'ملاحظة (اختيارية)'}>{(id) => <textarea id={id} className="input" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      <ErrorBanner text={error} />
    </Dialog>
  )
}
