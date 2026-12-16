import { dtf } from '../../lib/intl'
import { Permissions } from '../Permissions'
import { Link } from 'react-router'
import { CalendarDays, Clock, Plus, Save, Trash2, Umbrella } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, ApiError } from '../../api/client'
import { useUser, can, isFull } from '../../app/auth'
import { useLoad } from '../../lib/useLoad'
import { ErrorBanner } from '../../ui/Field'
import { NumberField, TextField } from '../../ui/form'
import { Loading, PageHead } from '../../ui/PageHead'
import { Button, Pill } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'

/* إعدادات الإدارة والموارد البشرية: سياسة الحضور، أنواع الإجازات، العطل الرسمية. */

const errorOf = (e: unknown) => (e instanceof ApiError ? Object.values(e.fields)[0] ?? e.message : 'تعذّر الحفظ. حاول مرة أخرى.')

interface Policy {
  grace_minutes: number; out_after_minutes: number; repeat_minutes: number; offline_max_hours: number
  absent_after: number | null; early_leave_minutes: number; overtime_after_minutes: number
}
interface PolicyReply { policy: Policy; defaults: Policy }

const FIELDS: { key: keyof Policy; label: string; unit: string; hint: string }[] = [
  { key: 'grace_minutes', label: 'مهلة السماح بالتأخير', unit: 'دقيقة', hint: 'من يصل خلال هذه المدة بعد بداية الدوام لا يُحسب متأخراً.' },
  { key: 'early_leave_minutes', label: 'حدّ الانصراف المبكر', unit: 'دقيقة', hint: 'من ينصرف قبل نهاية الدوام بأكثر من هذه المدة يُحسب انصرافه مبكراً.' },
  { key: 'overtime_after_minutes', label: 'يبدأ الإضافي بعد', unit: 'دقيقة', hint: 'الدقائق بعد نهاية الدوام تُحسب إضافياً إذا تجاوزت هذه المدة.' },
  { key: 'out_after_minutes', label: 'أقل مدة قبل تسجيل الانصراف', unit: 'دقيقة', hint: 'لا يُقبل تسجيل الانصراف قبل مرور هذه المدة على الحضور.' },
  { key: 'repeat_minutes', label: 'مدة اعتبار البصمة المكررة', unit: 'دقيقة', hint: 'بصمتان خلال هذه المدة تُحسبان بصمة واحدة.' },
  { key: 'offline_max_hours', label: 'أقصى مهلة لبصمة بلا إنترنت', unit: 'ساعة', hint: 'البصمة المحفوظة على الهاتف تُقبل إذا وصلت خلال هذه المدة.' },
]

function PolicyCard() {
  const { data, error, loading, reload } = useLoad<PolicyReply>('/settings/attendance-policy')
  const [form, setForm] = useState<Policy | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const toast = useToast()
  useEffect(() => { if (data) setForm(data.policy) }, [data])

  const dirty = !!(data && form && JSON.stringify(data.policy) !== JSON.stringify(form))
  const save = async () => {
    if (!form) return
    setBusy(true); setMsg(null)
    try {
      await api('/settings/attendance-policy', { method: 'PUT', body: form })
      toast('تم حفظ سياسة الحضور', 'ok')
      await reload()
    } catch (e) { setMsg(errorOf(e)) } finally { setBusy(false) }
  }

  return (
    <section className="card">
      <div className="card-h"><span className="ico-round"><Clock size={16} /></span><h2>سياسة الحضور</h2></div>
      <p className="card-note">تُطبَّق على كل الفروع. وإذا حُدّدت مهلة في دوام بعينه فهي التي تُطبَّق على ذلك الدوام. لا يُخصم من أحد تلقائياً.</p>
      <ErrorBanner text={error ?? msg} />
      {loading && !form ? <Loading /> : form && (
        <>
          <div className="set-grid">
            {FIELDS.map((f) => (
              <NumberField key={f.key} label={f.label} unit={f.unit} hint={f.hint} decimal={false}
                value={form[f.key] as number | null} onChange={(v) => setForm({ ...form, [f.key]: v ?? 0 })} />
            ))}
          </div>
          <div className="set-actions">
            <Button variant="primary" icon={<Save size={18} />} busy={busy} disabled={!dirty || busy} onClick={save}>حفظ</Button>
            <Button disabled={!dirty || busy} onClick={() => setForm(data!.policy)}>تراجع</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setForm(data!.defaults)}>القيم الأصلية</Button>
          </div>
        </>
      )}
    </section>
  )
}

interface LeaveType { id: number; code: string; name: string; annual_days: number | null; paid: boolean; deducts_balance: boolean; active: boolean; sort: number }

function LeaveTypesCard() {
  const { data, error, loading, reload } = useLoad<{ types: LeaveType[]; can_manage: boolean }>('/leave-types')
  const [name, setName] = useState('')
  const [days, setDays] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const toast = useToast()
  const manage = !!data?.can_manage

  const patch = async (t: LeaveType, change: Partial<LeaveType>) => {
    setMsg(null)
    try {
      await api(`/leave-types/${t.id}`, { method: 'PATCH', body: { name: t.name, annual_days: t.annual_days, paid: t.paid, deducts_balance: t.deducts_balance, active: t.active, ...change } })
      await reload()
    } catch (e) { setMsg(errorOf(e)) }
  }
  const add = async () => {
    if (name.trim().length < 2) { setMsg('اكتب اسم نوع الإجازة.'); return }
    setBusy(true); setMsg(null)
    try {
      await api('/leave-types', { method: 'POST', body: { name: name.trim(), annual_days: days ?? 0, paid: true, deducts_balance: true } })
      setName(''); setDays(null); toast('أُضيف نوع الإجازة', 'ok'); await reload()
    } catch (e) { setMsg(errorOf(e)) } finally { setBusy(false) }
  }

  return (
    <section className="card">
      <div className="card-h"><span className="ico-round"><Umbrella size={16} /></span><h2>أنواع الإجازات</h2></div>
      <p className="card-note">الاستحقاق السنوي هو الرصيد الافتراضي. أرصدة الموظفين تُحدَّد من ملف كل موظف.</p>
      <ErrorBanner text={error ?? msg} />
      {loading && !data ? <Loading /> : (
        <ul className="set-list">
          {data?.types.map((t) => (
            <li key={t.id} data-off={!t.active || undefined}>
              <div>
                <strong>{t.name}</strong>
                <small>{t.annual_days ? `${t.annual_days} يوماً في السنة` : 'بلا رصيد سنوي ثابت'}</small>
              </div>
              <div className="set-pills">
                <Pill tone={t.paid ? 'ok' : 'warn'}>{t.paid ? 'مدفوعة' : 'بدون راتب'}</Pill>
                <Pill tone="neutral">{t.deducts_balance ? 'تخصم من الرصيد' : 'لا تخصم'}</Pill>
                {manage && <Button size="md" variant="ghost" onClick={() => patch(t, { active: !t.active })}>{t.active ? 'إيقاف' : 'تفعيل'}</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {manage && (
        <div className="set-add">
          <TextField label="نوع جديد" value={name} onChange={setName} placeholder="مثال: إجازة دراسية" />
          <NumberField label="الاستحقاق السنوي" unit="يوم" decimal={false} value={days} onChange={setDays} />
          <Button variant="primary" icon={<Plus size={18} />} busy={busy} onClick={add}>إضافة</Button>
        </div>
      )}
    </section>
  )
}

interface Holiday { id: number; branch_id: number | null; date: string; name: string }

function HolidaysCard({ canEdit = true }: { canEdit?: boolean }) {
  const year = new Date().getFullYear()
  const { data, error, loading, reload } = useLoad<{ holidays: Holiday[] }>(`/holidays?year=${year}`)
  const [date, setDate] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const toast = useToast()

  const add = async () => {
    setBusy(true); setMsg(null)
    try {
      await api('/holidays', { method: 'POST', body: { date, name: name.trim() } })
      setDate(''); setName(''); toast('أُضيفت العطلة', 'ok'); await reload()
    } catch (e) { setMsg(errorOf(e)) } finally { setBusy(false) }
  }
  const remove = async (h: Holiday) => {
    try { await api(`/holidays/${h.id}`, { method: 'DELETE' }); await reload() } catch (e) { setMsg(errorOf(e)) }
  }
  const fmt = (d: string) => dtf('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(d + 'T12:00:00'))

  return (
    <section className="card">
      <div className="card-h"><span className="ico-round"><CalendarDays size={16} /></span><h2>العطل الرسمية {year}</h2></div>
      <p className="card-note">اليوم المعتمد عطلة لا يُحسب غياباً على أي موظف.</p>
      <ErrorBanner text={error ?? msg} />
      {loading && !data ? <Loading /> : data?.holidays.length ? (
        <ul className="set-list">
          {data.holidays.map((h) => (
            <li key={h.id}>
              <div><strong>{h.name}</strong><small>{fmt(h.date)}{h.branch_id ? ' · فرع محدد' : ' · كل الفروع'}</small></div>
              {canEdit && <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => remove(h)} aria-label={`حذف ${h.name}`}>حذف</Button>}
            </li>
          ))}
        </ul>
      ) : <p className="card-empty">لا توجد عطل مسجّلة لهذه السنة.</p>}
      {canEdit && <div className="set-add">
        <label className="set-date"><span>التاريخ</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <TextField label="اسم العطلة" value={name} onChange={setName} placeholder="مثال: عيد الفطر" />
        <Button variant="primary" icon={<Plus size={18} />} busy={busy} disabled={!date || name.trim().length < 2} onClick={add}>إضافة</Button>
      </div>}
    </section>
  )
}

export function SystemSettings() {
  const user = useUser()
  return (
    <div className="page set-page">
      <PageHead title="الإعدادات" eyebrow={can(user, 'attendance.policy') || can(user, 'holidays.manage') || can(user, 'leaves.decide') || user.role?.key === 'management' ? 'الإدارة' : 'حسابي'} />
      <div className="set-cols">
        {can(user, 'attendance.policy') && <PolicyCard />}
        {(can(user, 'leaves.decide') || user.role?.key === 'management' || isFull(user)) && <LeaveTypesCard />}
        {/* Management sees the holidays even without the right to change them. */}
        {(can(user, 'holidays.manage') || user.role?.key === 'management') && <HolidaysCard canEdit={can(user, 'holidays.manage')} />}
      </div>
      {can(user, 'permissions.manage') && (
        <section className="card set-perms">
          <h2>الصلاحيات</h2>
          <p className="muted">كل الصلاحيات المتاحة لكل دور، مع الاستثناءات لكل شخص. التشغيل والإيقاف بنقرة واحدة.</p>
          <Permissions embedded />
        </section>
      )}
      {!can(user, 'attendance.policy') && !can(user, 'holidays.manage') && !can(user, 'leaves.decide') && user.role?.key !== 'management' && (
        <section className="card"><h2>إعداداتي</h2><p className="muted">بيانات حسابك والمظهر ورمز الدخول في صفحة «حسابي»، وشرح الصفحات في «دليل الاستخدام».</p>
          <p><Link to="/account">حسابي</Link> · <Link to="/guide">دليل الاستخدام</Link></p></section>
      )}
    </div>
  )
}
