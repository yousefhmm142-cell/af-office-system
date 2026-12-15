import { ArrowUpCircle, BadgeCheck, CheckCheck, ChevronLeft, ExternalLink, Eye, Inbox, Palmtree, ReceiptText, Wallet, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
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
type Item = { type: Type; id: number; title: string; employee: { id: number; name: string; branch?: string | null } | null; branch: { id: number; name: string } | null; created_at: string; summary: string | null; can: Decision[]; link: string | null; preview?: Partial<Record<'approve' | 'reject', string[]>> }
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

/** The incoming requests: each one opens a preview of what the decision does, then the decision itself. */
export function Incoming() {
  const toast = useToast()
  const { data, error, loading, setData } = useLoad<Reply>('/approvals')
  const [params, setParams] = useSearchParams()
  const [type, setType] = useState<Type | 'all'>('all')
  const [openKey, setOpenKey] = useState<string | null>(() => params.get('open'))
  const items = data?.items ?? []
  const shown = type === 'all' ? items : items.filter((i) => i.type === type)
  const present = (Object.keys(TYPES) as Type[]).filter((k) => items.some((i) => i.type === k))
  const opened = openKey ? items.find((i) => `${i.type}-${i.id}` === openKey) ?? null : null
  const close = () => { setOpenKey(null); if (params.has('open')) { params.delete('open'); setParams(params, { replace: true }) } }

  return (
    <div className="ap">
      {present.length > 1 && <div className="ap-filters" role="radiogroup" aria-label="نوع الطلب">
        <button type="button" role="radio" aria-checked={type === 'all'} onClick={() => setType('all')}>الكل <small className="num">{items.length}</small></button>
        {present.map((k) => <button key={k} type="button" role="radio" aria-checked={type === k} data-hue={TYPES[k].hue} onClick={() => setType(k)}>{TYPES[k].icon}{TYPES[k].label} <small className="num">{items.filter((i) => i.type === k).length}</small></button>)}
      </div>}
      <ErrorBanner text={error} />
      {loading && !data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" />
        : shown.length === 0 ? <NxEmpty icon={<Inbox size={24} />} title="لا طلبات واردة" text="تظهر هنا طلبات الموظفين حين تصل، ويصلك إشعار بكل طلب جديد." />
        : <ul className="ap-list">
          {shown.map((i) => {
            const t = TYPES[i.type]
            return <li key={`${i.type}-${i.id}`} className="ap-item ap-click" data-hue={t.hue}>
              <button type="button" className="ap-hit" aria-label={`معاينة ${i.title}${i.employee ? ` من ${i.employee.name}` : ''}`} onClick={() => setOpenKey(`${i.type}-${i.id}`)} />
              <span className="ap-type">{t.icon}{t.label}</span>
              <div className="ap-body">
                {i.employee ? <span className="ap-who"><NxAvatar name={i.employee.name} size={34} /><span><b>{i.employee.name}</b><small>{i.employee.branch ?? i.branch?.name ?? ''}</small></span></span>
                  : i.branch && <span className="ap-who"><span><b>فرع {i.branch.name}</b></span></span>}
                <h3>{i.title}</h3>
                {i.summary && <p>{i.summary}</p>}
                <small className="ap-when">وصل {when(i.created_at)}</small>
              </div>
              <div className="ap-acts"><span className="ap-open"><Eye size={15} aria-hidden="true" /> معاينة واتخاذ القرار <ChevronLeft size={14} aria-hidden="true" /></span></div>
            </li>
          })}
        </ul>}
      {opened && <PreviewDialog item={opened} onClose={close} onDone={(decision) => {
        close()
        setData((d) => d && ({ items: d.items.filter((x) => !(x.type === opened.type && x.id === opened.id)), count: Math.max(0, d.count - 1) }))
        approvalsChanged()
        toast(`${DECISION[decision].done}: ${opened.title}`)
      }} />}
    </div>
  )
}

/** «معاينة»: the request, what each decision will do, a link to where it is carried out, then the decision. */
function PreviewDialog({ item, onClose, onDone }: { item: Item; onClose(): void; onDone(d: Decision): void }) {
  const [decision, setDecision] = useState<Decision>(item.can[0] ?? 'approve')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const d = DECISION[decision]
  const effect = item.preview?.[decision === 'reject' ? 'reject' : 'approve'] ?? []
  async function go() {
    setBusy(true); setError(null)
    try {
      await api(`/approvals/${item.type}/${item.id}`, { method: 'POST', body: { decision, note: note.trim() || null } })
      onDone(decision)
    } catch (e) {
      setError(e instanceof ApiError ? (e.status === 403 ? 'لا تملك صلاحية هذا القرار.' : Object.values(e.fields)[0] ?? e.message) : 'تعذّر حفظ القرار.')
    } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={() => !busy && onClose()} title={item.title} subtitle={item.employee ? `${item.employee.name}${item.employee.branch ? ` · ${item.employee.branch}` : ''}` : item.branch ? `فرع ${item.branch.name}` : undefined} icon={TYPES[item.type].icon} className="ap-preview"
      footer={<><Button onClick={onClose} disabled={busy}>إغلاق</Button><Button variant={d.variant} icon={d.icon} busy={busy} onClick={() => void go()}>تأكيد {d.label}</Button></>}>
      <div className="ap-pv">
        {item.summary && <p className="ap-pv-sum">{item.summary}</p>}
        <small className="ap-when">وصل {when(item.created_at)}</small>
        {item.can.length > 1 && <div className="ap-pv-choice" role="radiogroup" aria-label="القرار">
          {item.can.map((c) => <button key={c} type="button" role="radio" aria-checked={decision === c} data-d={c} onClick={() => setDecision(c)}>{DECISION[c].icon}{DECISION[c].label}</button>)}
        </div>}
        <section className="ap-pv-box" data-d={decision}>
          <h4><Eye size={16} aria-hidden="true" /> معاينة: ماذا يحدث بعد «{d.label}»؟</h4>
          {effect.length ? <ul>{effect.map((l, k) => <li key={k}>{l}</li>)}</ul> : <p>يُحفظ القرار ويصل إشعار لصاحب الطلب.</p>}
        </section>
        {item.link && <Link className="ap-pv-go" to={item.link}><ExternalLink size={16} aria-hidden="true" /> فتح مكان التنفيذ<small>{PLACE[item.type]}</small></Link>}
        <Field label={decision === 'reject' ? 'سبب الرفض (يصل لصاحب الطلب)' : 'ملاحظة (اختيارية)'}>{(id) => <textarea id={id} className="input" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <ErrorBanner text={error} />
      </div>
    </Dialog>
  )
}

const PLACE: Record<Type, string> = { leave: 'ملف الموظف', request: 'حيث يُنفَّذ الطلب', payslip_objection: 'صفحة الموظف في الدفعة', payroll_batch: 'صفحة الدفعة' }

/** The dashboard card: how many requests wait, the oldest few, each one opening straight to its preview. */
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
            <span className="ap-card-go"><Eye size={14} aria-hidden="true" /> معاينة</span>
          </Link>
        </li>)}
      </ul>}
    </section>
  )
}
