import { Inbox, HandCoins, MessageSquareWarning, BadgeCheck, BriefcaseBusiness, CalendarClock, Clock4, FileSignature, FileText, Palmtree, Printer, Timer, X } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, ApiError } from '../../api/client'
import { isDecider, useUser } from '../../app/auth'
import { Incoming, useApprovalsCount } from './Incoming'
import { clock12 } from '../../lib/format'
import { todayISO } from '../../lib/dates'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { useLoad } from '../../lib/useLoad'
import { useConfirm } from '../../ui/Confirm'
import { Dialog } from '../../ui/Dialog'
import { ErrorBanner, Field } from '../../ui/Field'
import { NxCard, NxEmpty, type Hue } from '../../ui/nx'
import { Button } from '../../ui/primitives'
import { TimeField } from '../../ui/TimeField'
import { useToast } from '../../ui/Toast'
import { requestStatus, shortDay } from './lib'

type Kind = 'leave' | 'permission' | 'overtime' | 'attendance_fix' | 'employment_letter' | 'salary_certificate' | 'advance' | 'complaint'
type Req = { id: number; kind: Exclude<Kind, 'leave' | 'permission'>; title: string; payload: Record<string, string | number | null>; status: string; note: string | null; decided_by: string | null; decided_at: string | null; created_at: string; has_document: boolean }
type Leave = { id: number; user_id: number; kind: string; leave_type_id: number | null; starts: string; ends: string; from_time: string | null; to_time: string | null; reason: string; status: string; created_at: string; type_name?: string | null }
type LeaveType = { id: number; name: string; annual_days: number | null; active: boolean }

const KINDS: Array<{ key: Kind; title: string; text: string; icon: ReactNode; hue: Hue }> = [
  { key: 'leave', title: 'إجازة', text: 'سنوية أو مرضية أو غيرها، ليوم أو أكثر.', icon: <Palmtree size={22} />, hue: 'sky' },
  { key: 'permission', title: 'إذن', text: 'خروج أو تأخير لساعات في يوم واحد.', icon: <Clock4 size={22} />, hue: 'violet' },
  { key: 'overtime', title: 'عمل إضافي', text: 'ساعات عملتها بعد الدوام وتريد احتسابها.', icon: <Timer size={22} />, hue: 'mint' },
  { key: 'attendance_fix', title: 'تسوية حضور', text: 'نسيت البصمة أو سُجّلت خطأ؟ صحّحها.', icon: <CalendarClock size={22} />, hue: 'amber' },
  { key: 'employment_letter', title: 'خطاب وظيفي', text: 'خطاب يثبت أنك تعمل في الشركة.', icon: <BriefcaseBusiness size={22} />, hue: 'rose' },
  { key: 'salary_certificate', title: 'شهادة راتب', text: 'شهادة براتبك لبنك أو جهة أخرى.', icon: <FileSignature size={22} />, hue: 'rose' },
  { key: 'advance', title: 'سلفة', text: 'مبلغ يُصرف لك مقدّماً ويُخصم من راتبك على أقساط.', icon: <HandCoins size={22} />, hue: 'mint' },
  { key: 'complaint', title: 'شكوى', text: 'مشكلة في العمل تريد أن تصل إلى الإدارة.', icon: <MessageSquareWarning size={22} />, hue: 'amber' },
]
const LEAVE_KIND: Record<string, string> = { annual: 'إجازة سنوية', sick: 'إجازة مرضية', other: 'إجازة', permission: 'إذن' }

type Row = { key: string; type: 'leave' | 'request'; id: number; title: string; detail: string; status: string; created: string; note?: string | null; document?: boolean }

/** «الطلبات»: for whoever decides, the incoming requests first, with their own requests one tab away; for everyone else «طلباتي». */
export function MyRequests() {
  const me = useUser()
  const [params, setParams] = useSearchParams()
  const decider = isDecider(me)
  const waiting = useApprovalsCount(decider)
  const [tab, setTabRaw] = useState<'in' | 'mine'>(() => decider && !params.get('new') && params.get('tab') !== 'mine' ? 'in' : 'mine')
  useDocumentTitle(decider ? 'الطلبات' : 'طلباتي')
  if (!decider) return <Mine />
  const setTab = (t: 'in' | 'mine') => { setTabRaw(t); setParams(t === 'mine' ? { tab: 'mine' } : {}, { replace: true }) }
  return (
    <div className="nx rq">
      <header className="rq-head rq-head-row">
        <span><h1>الطلبات</h1><p>{tab === 'in' ? 'الطلبات الواردة إليك. افتح أي طلب لمعاينة ما سيحدث قبل اعتماده.' : 'طلباتك أنت: اختر النوع واملأ نموذجه القصير.'}</p></span>
        {tab === 'in' && me.status && <Button variant="secondary" icon={<FileText size={16} />} onClick={() => setTab('mine')}>تقديم طلب لنفسي</Button>}
      </header>
      <div className="rq-tabs" role="tablist" aria-label="الطلبات">
        <button type="button" role="tab" aria-selected={tab === 'in'} onClick={() => setTab('in')}><Inbox size={16} aria-hidden="true" /> الطلبات الواردة{waiting > 0 && <span className="rq-badge num">{waiting}</span>}</button>
        {me.status && <button type="button" role="tab" aria-selected={tab === 'mine'} onClick={() => setTab('mine')}><FileText size={16} aria-hidden="true" /> طلباتي</button>}
      </div>
      {tab === 'in' || !me.status ? <Incoming /> : <Mine embedded />}
    </div>
  )
}

/** «طلباتي»: eight kinds of request, each a short form, and the list of everything I asked for. */
function Mine({ embedded = false }: { embedded?: boolean }) {
  const me = useUser()
  const toast = useToast()
  const confirm = useConfirm()
  const requests = useLoad<{ requests: Req[] }>('/requests')
  const leaves = useLoad<{ requests: Leave[] }>('/leaves')
  const [params, setParams] = useSearchParams()
  // «?new=leave» from the home page's quick actions opens that form straight away.
  const [open, setOpenRaw] = useState<Kind | null>(() => KINDS.find((k) => k.key === params.get('new'))?.key ?? null)
  const setOpen = (k: Kind | null) => { setOpenRaw(k); if (!k && params.has('new')) setParams({}, { replace: true }) }

  const rows: Row[] = [
    ...(leaves.data?.requests ?? []).filter((l) => l.user_id === me.id).map((l): Row => ({
      key: `l${l.id}`, type: 'leave', id: l.id, status: l.status, created: l.created_at,
      title: l.kind === 'permission' ? 'إذن' : l.type_name ?? LEAVE_KIND[l.kind] ?? 'إجازة',
      detail: l.kind === 'permission' ? `${shortDay(l.starts)} · ${clock12(l.from_time?.slice(0, 5))} – ${clock12(l.to_time?.slice(0, 5))}` : l.starts === l.ends ? shortDay(l.starts) : `${shortDay(l.starts)} – ${shortDay(l.ends)}`,
    })),
    ...(requests.data?.requests ?? []).map((r): Row => ({
      key: `r${r.id}`, type: 'request', id: r.id, title: r.title, status: r.status, created: r.created_at, note: r.note, document: r.has_document && r.status === 'approved',
      detail: describe(r),
    })),
  ].sort((a, b) => b.created.localeCompare(a.created))

  async function cancel(row: Row) {
    if (!(await confirm({ title: `إلغاء «${row.title}»؟`, message: 'يُسحب الطلب ولا يصل لمن يقرّر فيه.', confirmLabel: 'نعم، ألغِه', danger: true }))) return
    try {
      await api(row.type === 'leave' ? `/leaves/${row.id}/cancel` : `/requests/${row.id}/cancel`, { method: 'POST' })
      toast('أُلغي الطلب')
      void (row.type === 'leave' ? leaves.reload() : requests.reload())
    } catch (e) {
      toast(e instanceof ApiError ? e.message : 'تعذّر إلغاء الطلب.', 'danger')
    }
  }

  return (
    <div className={embedded ? 'rq-mine' : 'nx rq'}>
      {!embedded && <header className="rq-head"><h1>طلباتي</h1><p>اختر نوع الطلب واملأ نموذجه القصير. يصل لمن يقرّر فيه، وتتابع حالته هنا.</p></header>}
      <div className="rq-kinds">
        {KINDS.map((k) => <button key={k.key} type="button" className="rq-kind" data-hue={k.hue} onClick={() => setOpen(k.key)}>
          <span className="rq-kind-ico">{k.icon}</span><b>{k.title}</b><small>{k.text}</small>
        </button>)}
      </div>

      <NxCard title="كل طلباتي" icon={<FileText size={17} />}>
        <ErrorBanner text={requests.error ?? leaves.error} />
        {!requests.data || !leaves.data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" />
          : rows.length === 0 ? <NxEmpty icon={<FileText size={22} />} title="لم تقدّم أي طلب بعد" text="اختر نوع الطلب من البطاقات أعلاه." />
          : <ul className="rq-list">
            {rows.map((r) => {
              const st = requestStatus(r.status)
              return <li key={r.key}>
                <span className="rq-main"><b>{r.title}</b><small>{r.detail}</small>{r.note && <small className="rq-note">ملاحظة: {r.note}</small>}</span>
                <span className="nx-chip nx-chip-dot" data-hue={st.hue}>{st.label}</span>
                <span className="rq-acts">
                  {r.document && <Link className="nx-chip" data-hue="sky" to={`/requests/${r.id}/document`}><Printer size={14} aria-hidden="true" /> طباعة</Link>}
                  {(r.status === 'pending' || (r.type === 'leave' && r.status === 'escalated')) && <button type="button" className="nx-chip" data-hue="rose" onClick={() => void cancel(r)}><X size={14} aria-hidden="true" /> إلغاء</button>}
                </span>
              </li>
            })}
          </ul>}
      </NxCard>

      {open && <RequestDialog kind={open} onClose={() => setOpen(null)} onSent={(leave) => { setOpen(null); toast('أُرسل الطلب'); void (leave ? leaves.reload() : requests.reload()) }} />}
    </div>
  )
}

function describe(r: Req): string {
  const p = r.payload
  if (r.kind === 'overtime') return `${shortDay(String(p.date))} · ${p.minutes} دقيقة`
  if (r.kind === 'attendance_fix') return [shortDay(String(p.date)), p.check_in && `حضور ${clock12(String(p.check_in))}`, p.check_out && `انصراف ${clock12(String(p.check_out))}`].filter(Boolean).join(' · ')
  if (r.kind === 'advance') return [`${p.amount} شيكل`, p.installments && `على ${p.installments} أقساط`].filter(Boolean).join(' · ')
  if (r.kind === 'complaint') return String(p.subject ?? '')
  return [p.addressee && `إلى ${p.addressee}`, p.purpose].filter(Boolean).join(' · ') || shortDay(r.created_at)
}

function RequestDialog({ kind, onClose, onSent }: { kind: Kind; onClose(): void; onSent(leave: boolean): void }) {
  const meta = KINDS.find((k) => k.key === kind)!
  const types = useLoad<{ types: LeaveType[] }>(kind === 'leave' ? '/leave-types' : null)
  const today = todayISO()
  const [f, setF] = useState<Record<string, string>>({ date: today, starts: today, ends: today, minutes: '60' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const set = (k: string, v: string) => setF((o) => ({ ...o, [k]: v }))
  const leaveLike = kind === 'leave' || kind === 'permission'

  async function send(e?: FormEvent) {
    e?.preventDefault()
    if (busy) return
    setBusy(true); setError(null); setFields({})
    try {
      if (kind === 'leave') await api('/leaves', { method: 'POST', body: { leave_type_id: Number(f.type) || null, kind: f.type ? undefined : 'annual', starts: f.starts, ends: f.ends, reason: f.reason ?? '' } })
      else if (kind === 'permission') await api('/leaves', { method: 'POST', body: { kind: 'permission', starts: f.date, ends: f.date, from_time: f.from, to_time: f.to, reason: f.reason ?? '' } })
      else {
        const payload = kind === 'overtime' ? { date: f.date, minutes: Number(f.minutes), reason: f.reason ?? '' }
          : kind === 'attendance_fix' ? { date: f.date, check_in: f.in || null, check_out: f.out || null, reason: f.reason ?? '' }
          : kind === 'advance' ? { amount: Number(f.amount), installments: f.installments ? Number(f.installments) : null, reason: f.reason ?? '' }
          : kind === 'complaint' ? { subject: f.subject ?? '', details: f.details ?? '' }
          : { addressee: f.addressee || null, purpose: f.purpose || null }
        await api('/requests', { method: 'POST', body: { kind, payload } })
      }
      onSent(leaveLike)
    } catch (ex) {
      if (ex instanceof ApiError) {
        setFields(Object.fromEntries(Object.entries(ex.fields).map(([k, v]) => [k.replace(/^payload\./, ''), v])))
        setError(Object.keys(ex.fields).length ? null : ex.message)
      } else setError('تعذّر إرسال الطلب.')
    } finally { setBusy(false) }
  }

  const reason = <Field label="السبب" error={fields.reason}>{(id) => <textarea id={id} className="input" rows={3} maxLength={300} value={f.reason ?? ''} onChange={(e) => set('reason', e.target.value)} />}</Field>
  return (
    <Dialog open onClose={() => !busy && onClose()} title={`طلب ${meta.title}`} subtitle={meta.text} icon={meta.icon}
      footer={<><Button onClick={onClose} disabled={busy}>إلغاء</Button><Button variant="primary" icon={<BadgeCheck size={17} />} busy={busy} onClick={() => void send()}>إرسال الطلب</Button></>}>
      <form className="form-grid rq-form" onSubmit={send}>
        {kind === 'leave' && <>
          <Field label="نوع الإجازة" error={fields.leave_type_id ?? fields.kind}>{(id) => <select id={id} className="input select" value={f.type ?? ''} onChange={(e) => set('type', e.target.value)}>
            <option value="">اختر النوع…</option>
            {types.data?.types.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>}</Field>
          <div className="af-row2">
            <Field label="من يوم" error={fields.starts}>{(id) => <input id={id} type="date" className="input num" value={f.starts} onChange={(e) => set('starts', e.target.value)} />}</Field>
            <Field label="إلى يوم" error={fields.ends}>{(id) => <input id={id} type="date" className="input num" min={f.starts} value={f.ends} onChange={(e) => set('ends', e.target.value)} />}</Field>
          </div>
          {reason}
        </>}
        {kind === 'permission' && <>
          <Field label="اليوم" error={fields.starts}>{(id) => <input id={id} type="date" className="input num" value={f.date} onChange={(e) => set('date', e.target.value)} />}</Field>
          <div className="af-row2">
            <Field label="من الساعة" error={fields.from_time}>{(id) => <TimeField id={id} label="من الساعة" value={f.from ?? ''} onChange={(v) => set('from', v)} />}</Field>
            <Field label="إلى الساعة" error={fields.to_time}>{(id) => <TimeField id={id} label="إلى الساعة" value={f.to ?? ''} onChange={(v) => set('to', v)} />}</Field>
          </div>
          {reason}
        </>}
        {kind === 'overtime' && <>
          <div className="af-row2">
            <Field label="اليوم" error={fields.date}>{(id) => <input id={id} type="date" className="input num" max={today} value={f.date} onChange={(e) => set('date', e.target.value)} />}</Field>
            <Field label="المدة بالدقائق" error={fields.minutes}>{(id) => <input id={id} type="number" className="input num" min={15} max={720} step={15} value={f.minutes} onChange={(e) => set('minutes', e.target.value)} />}</Field>
          </div>
          {reason}
        </>}
        {kind === 'attendance_fix' && <>
          <Field label="اليوم" error={fields.date}>{(id) => <input id={id} type="date" className="input num" max={today} value={f.date} onChange={(e) => set('date', e.target.value)} />}</Field>
          <div className="af-row2">
            <Field label="وقت الحضور الصحيح" error={fields.check_in}>{(id) => <TimeField id={id} label="وقت الحضور" value={f.in ?? ''} onChange={(v) => set('in', v)} />}</Field>
            <Field label="وقت الانصراف الصحيح" error={fields.check_out}>{(id) => <TimeField id={id} label="وقت الانصراف" value={f.out ?? ''} onChange={(v) => set('out', v)} />}</Field>
          </div>
          <p className="rq-hint">اكتب أحد الوقتين على الأقل.</p>
          {reason}
        </>}
        {(kind === 'employment_letter' || kind === 'salary_certificate') && <>
          <Field label="الجهة الموجّه إليها (اختياري)" error={fields.addressee}>{(id) => <input id={id} className="input" maxLength={150} placeholder="مثال: بنك فلسطين" value={f.addressee ?? ''} onChange={(e) => set('addressee', e.target.value)} />}</Field>
          <Field label="الغرض (اختياري)" error={fields.purpose}>{(id) => <input id={id} className="input" maxLength={200} placeholder="مثال: فتح حساب" value={f.purpose ?? ''} onChange={(e) => set('purpose', e.target.value)} />}</Field>
          <p className="rq-hint">بعد الاعتماد يظهر زر «طباعة» بجانب الطلب.</p>
        </>}
        {kind === 'advance' && <>
          <div className="af-row2">
            <Field label="المبلغ بالشيكل" error={fields.amount}>{(id) => <input id={id} type="number" className="input num" min={1} step={1} value={f.amount ?? ''} onChange={(e) => set('amount', e.target.value)} />}</Field>
            <Field label="عدد الأقساط (اختياري)" error={fields.installments}>{(id) => <input id={id} type="number" className="input num" min={1} max={24} value={f.installments ?? ''} onChange={(e) => set('installments', e.target.value)} />}</Field>
          </div>
          {reason}
          <p className="rq-hint">يصل الطلب إلى من يدير الرواتب. بعد الموافقة تُسجَّل السلفة في رواتبك وتُخصم أقساطها.</p>
        </>}
        {kind === 'complaint' && <>
          <Field label="الموضوع" error={fields.subject}>{(id) => <input id={id} className="input" maxLength={120} value={f.subject ?? ''} onChange={(e) => set('subject', e.target.value)} />}</Field>
          <Field label="التفاصيل" error={fields.details}>{(id) => <textarea id={id} className="input" rows={5} maxLength={1000} value={f.details ?? ''} onChange={(e) => set('details', e.target.value)} />}</Field>
          <p className="rq-hint">تصل الشكوى إلى شؤون الموظفين وتتابعها من هنا.</p>
        </>}
        <ErrorBanner text={error} />
      </form>
    </Dialog>
  )
}
