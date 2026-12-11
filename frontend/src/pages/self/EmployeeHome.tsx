import { BadgeCheck, CalendarDays, ChevronLeft, Clock3, FileText, Fingerprint, FolderOpen, HandCoins, IdCard, Mail, MessageSquareWarning, Palmtree, Timer, Wallet } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { fetchBlobUrl } from '../../api/client'
import { Link } from 'react-router'
import { useUser } from '../../app/auth'
import { clock12, firstName, formatLongDate, formatWeekday, greeting } from '../../lib/format'
import { useLoad } from '../../lib/useLoad'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { ErrorBanner } from '../../ui/Field'
import { NxAvatar, NxCard, NxEmpty } from '../../ui/nx'
import { PunchCard } from '../attendance/PunchCard'
import { dayStatus, DAY_STATUS, money, monthTitle, PUNCH_SOURCE, requestStatus, shortDay, when } from './lib'

export type MeHome = {
  profile?: { has_avatar: boolean; department: string | null; hire_date: string | null; status: string | null }
  schedule: { name: string; start: string; end: string; grace_minutes: number } | null
  today: { in: string | null; out: string | null; status: string | null }
  last_punch: { at: string; kind: 'in' | 'out'; source: string } | null
  pending_requests: number
  leave_balances: Array<{ type_id: number; name: string; available: number | null; entitled: number | null }>
  last_payslip: { id: number; period: string; net: number; acknowledged_at: string | null } | null
  recent_requests: Array<{ type: 'leave' | 'request'; kind: string; title: string; date: string; status: string }>
  month: Array<{ date: string; status: string }>
}

const WEEK: Array<[string, string]> = [['س', 'السبت'], ['ح', 'الأحد'], ['ن', 'الاثنين'], ['ث', 'الثلاثاء'], ['ر', 'الأربعاء'], ['خ', 'الخميس'], ['ج', 'الجمعة']]
const LEGEND = ['present', 'late', 'absent', 'leave', 'missing', 'holiday'] as const

/** The employee's own home: the attendance button, today, what is waiting, balances, the last payslip and the month. */
export function EmployeeHome() {
  useDocumentTitle('الرئيسية')
  const user = useUser()
  const { data, error, loading, reload } = useLoad<MeHome>('/me/home')
  const now = new Date()
  const tracks = !!user.branch && !!user.modules?.includes('attendance')

  return (
    <div className="nx eh">
      <section className="eh-hero" data-tracks={tracks || undefined}>
        <div className="eh-id">
          <Photo id={user.id} name={user.name} has={!!data?.profile?.has_avatar} />
          <div className="eh-who">
            <span className="eh-date">{formatWeekday(now)} {formatLongDate(now)}</span>
            <h1>{greeting(now)}، {firstName(user.name)}</h1>
            <p className="eh-name">{user.name}</p>
            <div className="eh-tags">
              <span>{user.job_title || 'موظف'}</span>
              {data?.profile?.department && <span>{data.profile.department}</span>}
              {user.branch && <span>فرع {user.branch.name}</span>}
              {data?.profile?.status === 'trainee' && <span data-hue="amber">متدرّب</span>}
            </div>
            <div className="eh-meta">
              {data?.schedule && <span><Clock3 size={14} aria-hidden="true" /> دوامي <b className="num">{clock12(data.schedule.start)} – {clock12(data.schedule.end)}</b></span>}
            </div>
          </div>
        </div>
        {tracks && <div className="eh-punch"><PunchCard reminder onRecorded={() => void reload()} /></div>}
      </section>

      <nav className="eh-quick" aria-label="حركات سريعة">
        {QUICK.map((q) => <Link key={q.to} to={q.to} className="eh-q" data-hue={q.hue}><span className="eh-q-ico">{q.icon}</span><b>{q.label}</b></Link>)}
      </nav>

      {data?.schedule && <NxCard title="دوام اليوم" icon={<Clock3 size={17} />} className="eh-today">
        <p className="eh-shift"><b>{data.schedule.name}</b> <span className="num">{clock12(data.schedule.start)} – {clock12(data.schedule.end)}</span></p>
        <p className="eh-grace">مهلة السماح <b className="num">{data.schedule.grace_minutes}</b> دقيقة بعد بداية الدوام.</p>
        <div className="eh-inout">
          <span><small>الحضور</small><b className="num">{clock12(data.today.in) || '—'}</b></span>
          <span><small>الانصراف</small><b className="num">{clock12(data.today.out) || '—'}</b></span>
          <span><small>الحالة</small><b><span className="nx-chip nx-chip-dot" data-hue={dayStatus(data.today.status).hue}>{data.today.status ? dayStatus(data.today.status).label : 'لم تسجّل بعد'}</span></b></span>
        </div>
        {data.last_punch && <p className="eh-last"><Fingerprint size={14} aria-hidden="true" /> آخر تسجيل: {data.last_punch.kind === 'in' ? 'حضور' : 'انصراف'} · {when(data.last_punch.at)} · {PUNCH_SOURCE[data.last_punch.source] ?? data.last_punch.source}</p>}
      </NxCard>}
      {loading && !data && <div className="eh-skel" />}
      <ErrorBanner text={error} />

      {data && <>
        <div className="eh-tiles">
          <Link to="/requests" className="eh-tile" data-hue="amber">
            <FileText size={20} aria-hidden="true" /><span><small>طلبات قيد المراجعة</small><b className="num">{data.pending_requests}</b></span><ChevronLeft size={16} aria-hidden="true" />
          </Link>
          {data.last_payslip ? <Link to="/my-pay" className="eh-tile" data-hue={data.last_payslip.acknowledged_at ? 'mint' : 'rose'}>
            <Wallet size={20} aria-hidden="true" /><span><small>آخر كشف راتب · {monthTitle(data.last_payslip.period)}</small><b className="num">{money(data.last_payslip.net)} ₪</b>
              <em>{data.last_payslip.acknowledged_at ? 'أقررت باستلامه' : 'بانتظار إقرارك'}</em></span><ChevronLeft size={16} aria-hidden="true" />
          </Link> : <span className="eh-tile" data-hue="slate"><Wallet size={20} aria-hidden="true" /><span><small>آخر كشف راتب</small><b>لا يوجد بعد</b></span></span>}
        </div>

        <div className="eh-grid">
          <NxCard title="أرصدة الإجازات" icon={<Palmtree size={17} />} action={<Link className="nx-edit" to="/requests">طلب إجازة</Link>}>
            {data.leave_balances.length === 0 ? <p className="eh-muted">لم تُحدَّد أرصدتك بعد.</p> : <ul className="eh-bal">
              {data.leave_balances.map((b) => <li key={b.type_id}>
                <span>{b.name}</span>
                <b className="num">{b.available ?? '—'}</b><small>{b.entitled != null ? `من ${b.entitled} يوم` : 'يوم'}</small>
                {b.entitled ? <i style={{ inlineSize: `${Math.min(100, ((b.available ?? 0) / b.entitled) * 100)}%` }} /> : null}
              </li>)}
            </ul>}
          </NxCard>

          <NxCard title={`حضوري · ${monthTitle(data.month[0]?.date ?? new Date().toISOString())}`} icon={<CalendarDays size={17} />} action={tracks && <Link className="nx-edit" to="/attendance/me">التفاصيل</Link>}>
            <MonthCalendar days={data.month} />
          </NxCard>

          <NxCard title="آخر طلباتي" icon={<FileText size={17} />} action={<Link className="nx-edit" to="/requests">كل طلباتي</Link>}>
            {data.recent_requests.length === 0 ? <NxEmpty icon={<FileText size={20} />} title="لا توجد طلبات بعد" /> : <ul className="eh-reqs">
              {data.recent_requests.map((r, i) => <li key={i}>
                <span><b>{r.title}</b><small>{shortDay(r.date)}</small></span>
                <span className="nx-chip" data-hue={requestStatus(r.status).hue}>{requestStatus(r.status).label}</span>
              </li>)}
            </ul>}
          </NxCard>
        </div>
      </>}
    </div>
  )
}

const QUICK: Array<{ to: string; label: string; icon: ReactNode; hue: string }> = [
  { to: '/requests?new=leave', label: 'طلب إجازة', icon: <Palmtree size={20} />, hue: 'mint' },
  { to: '/requests?new=permission', label: 'إذن مغادرة', icon: <Timer size={20} />, hue: 'sky' },
  { to: '/requests?new=advance', label: 'طلب سلفة', icon: <HandCoins size={20} />, hue: 'amber' },
  { to: '/requests?new=salary_certificate', label: 'شهادة راتب', icon: <BadgeCheck size={20} />, hue: 'violet' },
  { to: '/requests?new=complaint', label: 'شكوى', icon: <MessageSquareWarning size={20} />, hue: 'rose' },
  { to: '/my-pay', label: 'رواتبي', icon: <Wallet size={20} />, hue: 'mint' },
  { to: '/messages', label: 'رسائلي', icon: <Mail size={20} />, hue: 'sky' },
  { to: '/me', label: 'ملفي', icon: <IdCard size={20} />, hue: 'slate' },
  { to: '/my-documents', label: 'مستنداتي', icon: <FolderOpen size={20} />, hue: 'violet' },
]

/** The person's own photo when there is one, otherwise their initials. */
function Photo({ id, name, has }: { id: number; name: string; has: boolean }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!has) return
    let made: string | null = null
    let dead = false
    void fetchBlobUrl(`/employees/${id}/avatar`).then((u) => { made = u; if (dead && u) URL.revokeObjectURL(u); else if (!dead) setUrl(u) })
    return () => { dead = true; if (made) URL.revokeObjectURL(made) }
  }, [id, has])
  return (
    <Link to="/me" className="eh-photo" aria-label="ملفي" title={has ? 'ملفي' : 'أضف صورتك من ملفي'}>
      {url ? <img src={url} alt="" /> : <NxAvatar name={name} size={112} />}
      <i aria-hidden="true" />
    </Link>
  )
}

/** The month as a small calendar, Saturday first, each day coloured by its state. */
export function MonthCalendar({ days }: { days: Array<{ date: string; status: string }> }) {
  if (!days.length) return <p className="eh-muted">لا توجد أيام بعد.</p>
  const first = new Date(`${days[0]!.date.slice(0, 7)}-01T12:00:00Z`)
  const lead = (first.getUTCDay() + 1) % 7
  const total = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  const byDate = new Map(days.map((d) => [d.date, d.status]))
  const ym = days[0]!.date.slice(0, 7)
  const used = new Set(days.map((d) => d.status))
  return (
    <div className="eh-cal-wrap">
      <div className="eh-cal" role="grid" aria-label="أيام الشهر">
        {WEEK.map(([short, name]) => <span key={name} className="eh-cal-h" title={name} aria-hidden="true">{short}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`x${i}`} />)}
        {Array.from({ length: total }, (_, i) => {
          const date = `${ym}-${String(i + 1).padStart(2, '0')}`
          const st = byDate.get(date)
          const s = dayStatus(st ?? 'future')
          return <span key={date} className="eh-cal-d num" data-hue={st ? s.hue : undefined} data-empty={!st || st === 'future' || undefined} title={`${i + 1} · ${s.label}`}>{i + 1}</span>
        })}
      </div>
      <ul className="eh-legend">{LEGEND.filter((k) => used.has(k)).map((k) => <li key={k}><i data-hue={DAY_STATUS[k]!.hue} />{DAY_STATUS[k]!.label}</li>)}</ul>
    </div>
  )
}
