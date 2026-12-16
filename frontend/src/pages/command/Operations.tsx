import { dtf } from '../../lib/intl'
import { Activity, AlarmClock, ArrowDown, ArrowUp, BadgeCheck, ClipboardList, ChevronLeft, Fuel, Gauge as GaugeIcon, Wrench, Zap } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, ApiError } from '../../api/client'
import { Dialog } from '../../ui/Dialog'
import { ErrorBanner } from '../../ui/Field'
import { NxAvatar, NxCard, NxDonut, NxEmpty, NxStat, type Hue } from '../../ui/nx'
import { useLoad } from '../../lib/useLoad'
import { clock12 } from '../../lib/format'
import type { CenterData } from './Center'
import { OperationsContext, type Operations } from '../dashboard/data'
import { LoadGauge } from '../dashboard/HomeCharts'
import { ChartLegend, OpsChart, chartNumber, type ChartPoint, type ChartUnits } from './OpsChart'

type Status = 'none' | 'draft' | 'submitted' | 'approved' | 'returned'
export type BranchPulse = {
  branch_id: number; branch: string; report: Status
  generators: { total: number; running: number | null; stopped: number | null; maintenance_due: number }
  fuel: { litres: number | null; daily_use: number | null; days_left: number | null; critical: boolean; as_of: string | null }
  load: { peak_pct: number | null; worst_generator: string | null; over_safe: boolean }
  distribution: { enabled: boolean; report: Status; zones_total: number; zones_supplied: number | null; supply_hours_avg: number | null }
  anomalies: Array<{ kind: string; text: string }>
  /** Last 14 days, oldest first. Optional until the server sends it. */
  series?: ChartPoint[]
  units?: ChartUnits
}
/** GET /command/branches/{id}/operations?days=N */
type BranchOperations = {
  branch: { id: number; name: string }
  units: ChartUnits
  days: Array<ChartPoint & { fuel_liters: number | null; peak_load_pct: number | null }>
  totals: { generation: number | null; distribution: number | null; avg_peak_load_pct: number | null; reported_days: number }
}
type Counts = { open: number; in_progress: number; done_today: number; overdue: number; segments: Record<'done' | 'active' | 'waiting' | 'late', number> }
type PersonGroup = { total: number; people: Array<{ user_id: number; name: string; times?: number }> }
type TrendPeriod = { attendance_on_time: number | null; task_close_minutes: number | null; generation_stability: number | null; anomaly_free: number | null }
type PendingReport = { module: 'generation' | 'distribution'; branch_id: number; branch: string; date: string; metrics: Record<string, number | null> }

export type OperationsData = {
  generation: BranchPulse[]
  tasks: {
    totals: Counts
    by_branch: Array<Counts & { branch: string; branch_id: number }>
    load: { busiest: { name: string; open: number } | null; idle_technicians: number; max_per_person: number; avg_per_person: number }
    hotspot: { zone: string; open: number } | null
  }
  exceptions: Record<'late_repeat' | 'early' | 'incomplete' | 'absent_streak', PersonGroup> & { in_field: number }
  health: { score: number; level: 'stable' | 'watch' | 'act'; reasons: string[] }
  trends: { this: TrendPeriod; last: TrendPeriod }
  thresholds: { safe_load: number; fuel_critical: number; fuel_watch: number }
  pending_reports: PendingReport[]
}

const reportStatus: Record<Status, [string, Hue]> = {
  none: ['لم يصل', 'slate'], draft: ['مسودة', 'slate'], submitted: ['بانتظار الاعتماد', 'amber'],
  approved: ['معتمد', 'mint'], returned: ['أُعيد للتعديل', 'rose'],
}

const shortDate = dtf('ar-EG-u-nu-latn-ca-gregory', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const friendlyDate = (date: string) => shortDate.format(new Date(`${date}T12:00:00Z`))

function ReportStatus({ name, status }: { name: string; status: Status }) {
  const [label, hue] = reportStatus[status]
  return <span className="nx-chip" data-hue={hue}>{name} · {label}</span>
}

export function HealthScore({ health, size = 76 }: { health: OperationsData['health']; size?: number }) {
  const [hue, label] = { stable: ['mint', 'مستقر'], watch: ['amber', 'يحتاج متابعة'], act: ['rose', 'يتطلب تدخلاً'] }[health.level] as [Hue, string]
  return <details className="nx-gm-health">
    <summary aria-label={`صحة التشغيل ${health.score} من 100 · ${label}`} title="اضغط لمعرفة الأسباب">
      <small className="nx-gm-health-cap">صحة التشغيل · من 100</small>
      <NxDonut parts={[{ value: health.score, hue }, { value: 100 - health.score, hue: 'slate' }]} center={health.score} size={size} />
      <span className="nx-chip" data-hue={hue}>{label}</span>
    </summary>
    <NxCard title="صحة التشغيل">
      {health.reasons.length ? <ul>{health.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul> : <p>لا توجد أسباب خفّضت المؤشر.</p>}
    </NxCard>
  </details>
}

export function GenerationPulse({ data }: { data: OperationsData }) {
  const [opened, setOpened] = useState<BranchPulse | null>(null)
  const branches = data.generation
  const counts = branches.reduce((total, branch) => ({
    running: total.running + (branch.generators.running ?? 0),
    reported: total.reported + Number(branch.generators.running !== null),
    generators: total.generators + branch.generators.total,
    due: total.due + branch.generators.maintenance_due,
    fuel: total.fuel + Number(branch.fuel.critical),
    load: total.load + Number(branch.load.over_safe),
    reports: total.reports + Number(branch.report === 'submitted' || branch.report === 'approved'),
  }), { running: 0, reported: 0, generators: 0, due: 0, fuel: 0, load: 0, reports: 0 })
  const drawn = branches.some(branch => branch.series?.length)
  return <NxCard title="نبض التوليد والتوزيع" icon={<Zap size={18} />} action={drawn && <span className="nx-gm-pulse-note">آخر 14 يوماً <ChartLegend units={{ generation: '', distribution: '' }} /></span>}>
    {branches.length === 0 ? <NxEmpty icon={<Zap size={22} />} title="لا توجد فروع مفعّلة للتوليد" /> : <>
      <div className="nx-stats nx-gm-generation-stats">
        <NxStat icon={<Zap size={17} />} label="مولدات تعمل" value={counts.reported ? counts.running : '—'} unit={`من ${counts.generators}`} hue="mint" />
        <NxStat icon={<Wrench size={17} />} label="مولدات للصيانة" value={counts.due} hue="amber" />
        <NxStat icon={<Fuel size={17} />} label="وقود حرج" value={counts.fuel} hue="rose" />
        <NxStat icon={<GaugeIcon size={17} />} label="حمل مرتفع" value={counts.load} hue="amber" />
        <NxStat icon={<ClipboardList size={17} />} label="تقارير اليوم" value={counts.reports} unit={`من ${branches.length}`} hue="sky" />
      </div>
      <div className="nx-gm-branches">
        {branches.map(branch => <BranchCard key={branch.branch_id} branch={branch} thresholds={data.thresholds} onOpen={() => setOpened(branch)} />)}
      </div>
    </>}
    {opened && <BranchOperationsDialog branch={opened} thresholds={data.thresholds} onClose={() => setOpened(null)} />}
  </NxCard>
}

const lastValue = (series: ChartPoint[] | undefined, key: 'generation' | 'distribution') => series?.findLast(point => point[key] !== null)?.[key] ?? null
const loadHue = (pct: number | null, safe: number): Hue => pct === null ? 'slate' : pct >= safe ? 'rose' : pct >= safe * .85 ? 'amber' : 'mint'

/** One branch, short: today's figures over a soft drawing of the last two weeks. The whole card opens the details. */
export function BranchCard({ branch, thresholds, onOpen }: { branch: BranchPulse; thresholds: OperationsData['thresholds']; onOpen(): void }) {
  const { fuel, load, distribution } = branch
  const warning = fuel.critical || load.over_safe || branch.anomalies.length > 0
  const series = branch.series?.length ? branch.series : null
  const units = branch.units ?? { generation: '', distribution: '' }
  const generation = lastValue(series ?? undefined, 'generation')
  const supplied = lastValue(series ?? undefined, 'distribution')
  return <button type="button" className="nx-card nx-gm-spark-card" data-warning={warning || undefined} onClick={onOpen}
    aria-label={`تفاصيل التوليد والتوزيع · ${branch.branch}`} aria-haspopup="dialog">
    <span className="nx-gm-spark-head">
      <b>{branch.branch}</b>
      <span className="nx-gm-peak" data-hue={loadHue(load.peak_pct, thresholds.safe_load)} title={load.worst_generator ?? undefined}>
        <GaugeIcon size={13} aria-hidden="true" /> ذروة الحمل <b className="num">{load.peak_pct === null ? '—' : `${load.peak_pct}%`}</b>
      </span>
    </span>
    {series ? <>
      <span className="nx-gm-spark-figs">
        <span data-series="generation"><small><i />التوليد</small><span><b className="num">{chartNumber(generation)}</b> <small>{units.generation}</small></span></span>
        {distribution.enabled && <span data-series="distribution"><small><i />التوزيع</small><span><b className="num">{chartNumber(supplied)}</b> <small>{units.distribution}</small></span></span>}
      </span>
      <OpsChart compact points={distribution.enabled ? series : series.map(point => ({ ...point, distribution: null }))} units={units} />
    </> : <span className="nx-gm-spark-none">{generatorsText(branch)}</span>}
    <span className="nx-gm-chips">
      {branch.report === 'none' && (!distribution.enabled || distribution.report === 'none')
        ? <span className="nx-chip">لا تقرير اليوم</span> : <>
          <ReportStatus name="التوليد" status={branch.report} />
          {distribution.enabled && <ReportStatus name="التوزيع" status={distribution.report} />}
        </>}
      {fuel.critical && <span className="nx-chip" data-hue="rose">وقود حرج</span>}
      {branch.anomalies.length > 0 && <span className="nx-chip" data-hue="rose" title={branch.anomalies.map(item => item.text).join('، ')}>
        <AlarmClock size={12} aria-hidden="true" /> {branch.anomalies.length} {branch.anomalies.length === 1 ? 'تنبيه' : 'تنبيهات'}</span>}
    </span>
  </button>
}

const generatorsText = ({ generators }: BranchPulse) =>
  `المولدات: ${generators.running ?? '—'} عاملة · ${generators.stopped ?? '—'} متوقفة · ${generators.maintenance_due} للصيانة`

const RANGES = [7, 30, 90] as const

/** A branch's generation and distribution over a chosen period, with the totals and today's state. */
export function BranchOperationsDialog({ branch, thresholds, onClose }: { branch: BranchPulse; thresholds: OperationsData['thresholds']; onClose(): void }) {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30)
  const { data, loading, error } = useLoad<BranchOperations>(`/command/branches/${branch.branch_id}/operations?days=${days}`)
  const { fuel, load, distribution } = branch
  const units = data?.units ?? branch.units ?? { generation: '', distribution: '' }
  const fuelHue = fuel.critical ? 'rose' : fuel.days_left !== null && fuel.days_left < thresholds.fuel_watch ? 'amber' : 'mint'
  const shown = data && data.days.length > 0
  return <Dialog title={branch.branch} subtitle={`التوليد والتوزيع · آخر ${days} يوماً`} icon={<Zap size={18} />} open onClose={onClose} className="nx nx-gm-ops-dialog">
    <div className="nx-gm-ops-bar">
      <div className="cc-seg sm" role="radiogroup" aria-label="الفترة">
        {RANGES.map(range => <button key={range} type="button" role="radio" aria-checked={days === range} onClick={() => setDays(range)}>{range} يوماً</button>)}
      </div>
      <ChartLegend units={units} />
    </div>
    <div className="nx-gm-ops-totals">
      <div data-series="generation"><small>مجموع التوليد</small><b className="num">{chartNumber(data?.totals.generation)}</b><small>{units.generation}</small></div>
      {distribution.enabled && <div data-series="distribution"><small>مجموع التوزيع</small><b className="num">{chartNumber(data?.totals.distribution)}</b><small>{units.distribution}</small></div>}
      <div><small>متوسط ذروة الحمل</small><b className="num">{data?.totals.avg_peak_load_pct == null ? '—' : `${chartNumber(data.totals.avg_peak_load_pct)}%`}</b></div>
      <div><small>أيام فيها تقرير</small><b className="num">{data ? data.totals.reported_days : '—'}</b><small>من {days}</small></div>
    </div>
    {error ? <ErrorBanner text={error} />
      : !data ? <div className="nx-gm-chart-skel" aria-label="جارٍ تحميل الرسم" role="status" />
      : shown ? <div className="nx-gm-bigchart" data-loading={loading || undefined}>
        <OpsChart points={distribution.enabled ? data.days : data.days.map(day => ({ ...day, distribution: null }))} units={units} />
        <small className="nx-gm-chart-hint">مرّر المؤشر على الرسم، أو استعمل الأسهم، لرؤية قيم كل يوم.</small>
      </div>
      : <NxEmpty icon={<Zap size={22} />} title="لا توجد تقارير في هذه الفترة" />}
    <div className="nx-gm-ops-now">
      <h3>الآن</h3>
      <div className="nx-gm-chips">
        <ReportStatus name="التوليد" status={branch.report} />
        {distribution.enabled && <ReportStatus name="التوزيع" status={distribution.report} />}
        <span className="nx-chip nx-chip-dot" data-hue="mint">عاملة {branch.generators.running ?? '—'}</span>
        <span className="nx-chip nx-chip-dot" data-hue="slate">متوقفة {branch.generators.stopped ?? '—'}</span>
        <span className="nx-chip nx-chip-dot" data-hue="amber">تحتاج إلى صيانة {branch.generators.maintenance_due}</span>
        <span className="nx-chip" data-hue={loadHue(load.peak_pct, thresholds.safe_load)}>ذروة الحمل <span className="num" dir="ltr">{load.peak_pct === null ? '—' : `${load.peak_pct}%`}</span>{load.worst_generator && ` · ${load.worst_generator}`}</span>
        <span className="nx-chip" data-hue={fuelHue}>{fuel.days_left === null ? 'كفاية الوقود غير متاحة' : `الوقود يكفي ${fuel.days_left} يوم`}{fuel.litres !== null && ` · ${fuel.litres} لتر`}</span>
      </div>
      {distribution.zones_supplied !== null && <p>غُذّيت {distribution.zones_supplied} من {distribution.zones_total} مناطق{distribution.supply_hours_avg !== null && ` · ${distribution.supply_hours_avg} ساعة بالمتوسط`}</p>}
      {branch.anomalies.map(item => <p className="nx-gm-anomaly" key={item.kind} data-hue="rose"><AlarmClock size={15} /> {item.text}</p>)}
    </div>
    <MiniGauges id={branch.branch_id} />
    <div className="nx-gm-ops-links">
      <Link className="nx-chip nx-gm-ops-link" data-hue="rose" to={`/operations?branch=${branch.branch_id}`}>التوليد والتوزيع للفرع كاملاً <ChevronLeft size={14} aria-hidden="true" /></Link>
      <Link className="nx-chip nx-gm-ops-link" data-hue="sky" to={`/branches/${branch.branch_id}`}>صفحة الفرع <ChevronLeft size={14} aria-hidden="true" /></Link>
    </div>
  </Dialog>
}

/** The generators' load gauges of the branch's latest report, small, exactly as its manager sees them. */
function MiniGauges({ id }: { id: number }) {
  const home = useLoad<Operations>(`/command/branches/${id}/home`)
  if (!home.data?.reports.length) return null
  return <OperationsContext.Provider value={home.data}><div className="op-mini"><LoadGauge /></div></OperationsContext.Provider>
}

function BranchLink({ id, name }: { id: number; name: string }) {
  return <Link className="nx-gm-branch-link" to={`/branches/${id}`}>{name}<ChevronLeft size={14} aria-hidden="true" /></Link>
}

export function TasksBrief({ data }: { data: OperationsData['tasks'] }) {
  const { totals, by_branch: branches, load, hotspot } = data
  // The same counting as the four figures above: an overdue task is also in progress or waiting.
  const cols: Array<[string, string, 'sky' | 'slate' | 'mint' | 'rose', (b: Counts) => number]> = [
    ['active', 'قيد التنفيذ', 'sky', (b) => b.in_progress], ['waiting', 'معلّقة', 'slate', (b) => Math.max(0, b.open - b.in_progress)],
    ['done', 'أُنجزت اليوم', 'mint', (b) => b.done_today], ['late', 'منها متأخرة', 'rose', (b) => b.overdue]]
  return <NxCard title="ملخص المهام الميدانية" icon={<ClipboardList size={18} />}>
    <div className="ex-tiles ex-tiles-4">
      <span data-hue="sky"><b className="num">{totals.in_progress}</b><small>قيد التنفيذ</small></span>
      <span data-hue="slate"><b className="num">{Math.max(0, totals.open - totals.in_progress)}</b><small>معلّقة</small></span>
      <span data-hue="mint"><b className="num">{totals.done_today}</b><small>أُنجزت اليوم</small></span>
      <span data-hue="rose"><b className="num">{totals.overdue}</b><small>منها متأخرة</small></span>
    </div>
    <div className="nx-tbl-wrap"><table className="nx-tbl tb-tasks">
      <thead><tr><th scope="col">الفرع</th>{cols.map(([k, label]) => <th key={k} scope="col">{label}</th>)}</tr></thead>
      <tbody>{branches.map(branch => <tr key={branch.branch_id}>
        <td><BranchLink id={branch.branch_id} name={branch.branch} /></td>
        {cols.map(([k, , hue, n]) => <td key={k}><span className="tb-n num" data-hue={hue} data-zero={n(branch) === 0 || undefined}>{n(branch)}</span></td>)}
      </tr>)}</tbody>
    </table></div>
    <p>{load.busiest && `أكثر فني ضغطاً: ${load.busiest.name} (${load.busiest.open} مهام) · `}{load.idle_technicians} فنيين حاضرين بلا مهام</p>
    {hotspot && <p>أعلى تركّز للمهام في {hotspot.zone} · {hotspot.open} مهام مفتوحة</p>}
  </NxCard>
}

export function Exceptions({ data, onPerson }: { data: OperationsData['exceptions']; onPerson(id: number): void }) {
  const groups = [['late_repeat', 'تأخر متكرر', 'amber'], ['early', 'خروج مبكر', 'violet'], ['incomplete', 'سجلات غير مكتملة', 'sky'], ['absent_streak', 'غياب متتالٍ', 'rose']] as const
  return <NxCard title="استثناءات الحضور" icon={<AlarmClock size={18} />} action={<span className="nx-chip" data-hue="sky">في مهمة خارجية الآن · <b className="num">{data.in_field}</b></span>}>
    <div className="nx-exc-grid">
      {groups.map(([key, title, hue]) => <section className="nx-exc" data-hue={hue} data-empty={data[key].total === 0 || undefined} key={key}>
        <header><span>{title}</span><b className="num">{data[key].total}</b></header>
        {data[key].total === 0 ? <small>لا أحد</small> : <div className="nx-exc-people">
          {data[key].people.slice(0, 4).map(person => <button type="button" key={person.user_id} onClick={() => onPerson(person.user_id)} title={person.name}>
            <NxAvatar name={person.name} size={24} /><span>{person.name}</span>{person.times !== undefined && <small className="num">{person.times}</small>}
          </button>)}
          {data[key].total > Math.min(4, data[key].people.length) && <small>و{data[key].total - Math.min(4, data[key].people.length)} آخرون</small>}
        </div>}
      </section>)}
    </div>
  </NxCard>
}

export function Trends({ data }: { data: OperationsData['trends'] }) {
  const metrics = [['attendance_on_time', 'الالتزام بالحضور', '%'], ['task_close_minutes', 'متوسط زمن إغلاق المهمة', ' دقيقة'],
    ['generation_stability', 'انتظام تقارير التوليد', '%']] as const
  return <NxCard title="اتجاهات التشغيل" icon={<Activity size={18} />}>
    <div className="nx-gm-trends">
      <div><span>المؤشر</span><b>الأسبوع الحالي</b><b>السابق</b></div>
      {metrics.map(([key, label, unit]) => {
        const current = data.this[key]
        const previous = data.last[key]
        const delta = current !== null && previous !== null ? (current - previous) * (key === 'task_close_minutes' ? -1 : 1) : 0
        return <div key={key}>
          <span>{label}</span>
          <span className="nx-gm-trend-value">{current === null ? '—' : current + unit}
            {delta !== 0 && <span data-hue={delta > 0 ? 'mint' : 'rose'} aria-label={delta > 0 ? 'تحسّن' : 'تراجع'}>{delta > 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />}</span>}
          </span>
          <span>{previous === null ? '—' : previous + unit}</span>
        </div>
      })}
    </div>
    {data.this.anomaly_free !== null && <p>تقارير بلا انحرافات هذا الأسبوع · {data.this.anomaly_free}%</p>}
  </NxCard>
}

type Leave = CenterData['decisions']['leaves'][number]
const reportTitle = (report: PendingReport) => report.module === 'generation' ? 'تقرير التوليد' : 'كشف التوزيع'

export function OperationsDecisions({ leaves, reports, onPerson, reload }: {
  leaves: Leave[]; reports: PendingReport[]; onPerson(id: number): void; reload(): void
}) {
  const [decision, setDecision] = useState<{ leave: Leave; action: 'approved' | 'rejected' } | null>(null)
  const [showReports, setShowReports] = useState(false)
  const [report, setReport] = useState<PendingReport | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!decision || saving) return
    setSaving(true)
    setError('')
    try {
      await api(`/leaves/${decision.leave.id}`, { method: 'PATCH', body: { action: decision.action, note: note.trim() || null } })
      setDecision(null)
      reload()
    } catch (exception) {
      setError(exception instanceof ApiError ? Object.values(exception.fields)[0] ?? exception.message : 'تعذّر حفظ القرار.')
    } finally {
      setSaving(false)
    }
  }
  const generationReports = reports.filter(item => item.module === 'generation')
  const distributionReports = reports.filter(item => item.module === 'distribution')
  return <NxCard title="الإجازات وتقارير الفروع" icon={<BadgeCheck size={18} />}>
    {leaves.length === 0 && reports.length === 0 && <NxEmpty icon={<BadgeCheck size={20} />} title="لا توجد طلبات محالة أو تقارير بانتظار الاعتماد" />}
    {leaves.map(leave => <section className="nx-gm-exception" key={leave.id}>
      <button className="nx-gm-person" type="button" onClick={() => onPerson(leave.user_id)}><NxAvatar name={leave.name} size={32} /> {leave.name}</button>
      <p>{leave.reason}</p>
      <small>{friendlyDate(leave.starts)}{leave.ends !== leave.starts && ` – ${friendlyDate(leave.ends)}`}{leave.from_time && ` · ${clock12(leave.from_time.slice(0, 5))} – ${clock12(leave.to_time?.slice(0, 5))}`}</small>
      <div className="nx-gm-chips">
        {(['approved', 'rejected'] as const).map(action => <button type="button" className="nx-chip" data-hue={action === 'approved' ? 'mint' : 'rose'} key={action}
          onClick={() => { setDecision({ leave, action }); setNote(''); setError('') }}>{action === 'approved' ? 'موافقة' : 'رفض'}</button>)}
      </div>
    </section>)}
    {reports.length > 0 && <div className="nx-gm-report nx-gm-report-summary">
      <span><b>تقارير بانتظار الاعتماد</b><br /><small>التوليد {generationReports.length} · التوزيع {distributionReports.length}</small></span>
      <button className="nx-chip" data-hue="sky" type="button" onClick={() => setShowReports(true)}>عرض التقارير</button>
    </div>}
    {showReports && !report && <Dialog title="تقارير بانتظار الاعتماد" open onClose={() => setShowReports(false)}>
      {([['تقارير التوليد', generationReports], ['كشوف التوزيع', distributionReports]] as const).map(([title, items]) => items.length > 0 &&
        <section key={title}><h3>{title} <span className="nx-chip">{items.length}</span></h3>
          {items.map(item => <div className="nx-gm-report" key={`${item.branch_id}-${item.date}`}>
            <span>{item.branch} · {friendlyDate(item.date)}</span>
            <button className="nx-chip" data-hue="sky" type="button" onClick={() => setReport(item)} aria-label={`فتح ${reportTitle(item)} · ${item.branch} · ${friendlyDate(item.date)}`}>فتح التقرير</button>
          </div>)}
        </section>
      )}
    </Dialog>}
    {decision && <Dialog title={decision.action === 'approved' ? 'تأكيد الموافقة' : 'تأكيد الرفض'} subtitle={decision.leave.name} open onClose={() => { if (!saving) setDecision(null) }}>
      <form className="nx-gm-decision" onSubmit={save}>
        <label>ملاحظة (اختياري)<textarea maxLength={500} value={note} onChange={event => setNote(event.target.value)} rows={3} /></label>
        {error && <p role="alert" data-hue="rose">{error}</p>}
        <button type="submit" className="nx-chip" data-hue={decision.action === 'approved' ? 'mint' : 'rose'} disabled={saving}>{saving ? 'جارٍ الحفظ…' : 'تأكيد القرار'}</button>
      </form>
    </Dialog>}
    {report && <PendingReportDialog key={`${report.module}/${report.branch_id}/${report.date}`} report={report} close={() => setReport(null)} />}
  </NxCard>
}

type Run = { start: string; end: string; loads?: (number | null)[]; loadUnit?: string }
type ReportFigures = {
  notes?: string; names: { generators?: Record<number, string>; zones?: Record<number, string>; fuel?: Record<number, string> }
  fuel?: Array<{ fuelTypeId: number; openingBalance: number | null; closingBalance: number | null; receivedQty: number | null; consumption: number | null }>
  generators?: Array<{ generatorId: number; didRun: boolean; runHours: number | null; runs: Run[]; loads?: (number | null)[]; bandLoads?: (number | null)[]; loadUnit?: string; temperatureC?: number; oilPressure?: number; notes?: string }>
  maintenance?: Array<{ generatorId: number; types: string[]; notes?: string }>
  zones?: Array<{ zoneId: number; supplied: boolean; supplyHours: number | null; runs: Run[] }>
}
const loadText = (readings?: (number | null)[], unit?: string) => readings?.some(v => v !== null)
  ? `${readings.map(v => v ?? '—').join(' / ')} ${unit === 'kW' ? 'كيلوواط' : 'أمبير'}` : null

function Runs({ runs }: { runs: Run[] }) {
  return <ul>{runs.filter(run => run.start && run.end).map((run, index) => <li key={index}>
    {clock12(run.start)} – {clock12(run.end)}{loadText(run.loads, run.loadUnit) && ` · ${loadText(run.loads, run.loadUnit)}`}
  </li>)}</ul>
}

const maintenanceLabels: Record<string, string> = {
  oil_change: 'تغيير الزيت', oil_filter: 'فلتر الزيت', fuel_filter: 'فلتر الوقود', air_filter: 'فلتر الهواء',
  cooling: 'التبريد', battery: 'البطارية', belt: 'الأحزمة', electrical: 'الكهرباء', other: 'أخرى',
}

function PendingReportDialog({ report, close }: { report: PendingReport; close(): void }) {
  const { data, loading, error } = useLoad<{ status: Status; figures: ReportFigures }>(`/command/operations/${report.branch_id}/${report.module}/${report.date}`)
  const figures = data?.figures
  return <Dialog title={reportTitle(report)} subtitle={`${report.branch} · ${friendlyDate(report.date)}`} open onClose={close}>
    <ReportStatus name={reportTitle(report)} status={data?.status ?? 'submitted'} />
    <dl>{Object.entries(report.metrics).map(([label, value]) => <div className="nx-gm-report" key={label}><dt>{label}</dt><dd>{value ?? '—'}</dd></div>)}</dl>
    {loading && <p role="status">جارٍ تحميل تفاصيل التقرير…</p>}
    {error && <p role="alert">{error}</p>}
    {figures && <div className="nx-gm-decision">
      {figures.fuel?.map(fuel => <NxCard key={fuel.fuelTypeId} title={figures.names.fuel?.[fuel.fuelTypeId] ?? 'وقود'}>
        <p>الرصيد الافتتاحي {fuel.openingBalance ?? '—'} · الوارد {fuel.receivedQty ?? '—'} · الرصيد المتبقي {fuel.closingBalance ?? '—'} لتر</p>
      </NxCard>)}
      {figures.generators?.map(generator => <NxCard key={generator.generatorId} title={figures.names.generators?.[generator.generatorId] ?? 'مولد'}>
        <p>{generator.didRun ? `عمل · ${generator.runHours ?? '—'} ساعة` : 'لم يعمل'}</p>
        <Runs runs={generator.runs ?? []} />
        {loadText(generator.loads, generator.loadUnit) && <p>الحمل · {loadText(generator.loads, generator.loadUnit)}</p>}
        {generator.temperatureC != null && <p>درجة الحرارة · {generator.temperatureC}</p>}
        {generator.oilPressure != null && <p>ضغط الزيت · {generator.oilPressure}</p>}
        {generator.notes && <p>{generator.notes}</p>}
      </NxCard>)}
      {figures.maintenance?.length ? <NxCard title="الصيانات"><ul>{figures.maintenance.map((item, index) => <li key={index}>
        {figures.names.generators?.[item.generatorId] ?? 'مولد'} · {item.types.map(type => maintenanceLabels[type] ?? 'أخرى').join('، ')}{item.notes && ` · ${item.notes}`}
      </li>)}</ul></NxCard> : null}
      {figures.zones?.map(zone => <NxCard key={zone.zoneId} title={figures.names.zones?.[zone.zoneId] ?? 'منطقة'}>
        <p>{zone.supplied ? `غُذّيت · ${zone.supplyHours ?? '—'} ساعة` : 'لم تُغذّ'}</p>
        <Runs runs={zone.runs ?? []} />
      </NxCard>)}
      {figures.notes && <p>{figures.notes}</p>}
    </div>}
    <Link className="nx-chip" data-hue="sky" to={`/branches/${report.branch_id}`}>فتح صفحة الفرع</Link>
  </Dialog>
}
