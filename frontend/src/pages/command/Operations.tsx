import { Activity, AlarmClock, ArrowDown, ArrowUp, BadgeCheck, ClipboardList, ChevronLeft, Fuel, Gauge as GaugeIcon, Wrench, Zap } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { api, ApiError } from '../../api/client'
import { Dialog } from '../../ui/Dialog'
import { Gauge } from '../../ui/fx/Gauge'
import { NxAvatar, NxCard, NxDonut, NxEmpty, NxStat, type Hue } from '../../ui/nx'
import { useLoad } from '../../lib/useLoad'
import { clock12 } from '../../lib/format'
import type { CenterData } from './Center'

type Status = 'none' | 'draft' | 'submitted' | 'approved' | 'returned'
type BranchPulse = {
  branch_id: number; branch: string; report: Status
  generators: { total: number; running: number | null; stopped: number | null; maintenance_due: number }
  fuel: { litres: number | null; daily_use: number | null; days_left: number | null; critical: boolean; as_of: string | null }
  load: { peak_pct: number | null; worst_generator: string | null; over_safe: boolean }
  distribution: { enabled: boolean; report: Status; zones_total: number; zones_supplied: number | null; supply_hours_avg: number | null }
  anomalies: Array<{ kind: string; text: string }>
}
type Counts = { open: number; in_progress: number; done_today: number; overdue: number; segments: Record<'done' | 'active' | 'waiting' | 'late', number> }
type PersonGroup = { total: number; people: Array<{ user_id: number; name: string; times?: number }> }
type TrendPeriod = { attendance_on_time: number | null; task_close_minutes: number | null; generation_stability: number | null; anomaly_free: number | null }
type PendingReport = { module: 'generation' | 'distribution'; branch_id: number; branch: string; date: string; metrics: Record<string, number | null> }

export type OperationsData = {
  distribution_comparison: Array<{ id: number; name: string; date: string | null; value: number | null; total: number }>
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

const shortDate = new Intl.DateTimeFormat('ar-EG-u-nu-latn-ca-gregory', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const friendlyDate = (date: string) => shortDate.format(new Date(`${date}T12:00:00Z`))

function ReportStatus({ name, status }: { name: string; status: Status }) {
  const [label, hue] = reportStatus[status]
  return <span className="nx-chip" data-hue={hue}>{name} · {label}</span>
}

export function HealthScore({ health }: { health: OperationsData['health'] }) {
  const [hue, label] = { stable: ['mint', 'مستقر'], watch: ['amber', 'يحتاج متابعة'], act: ['rose', 'يتطلب تدخلاً'] }[health.level] as [Hue, string]
  return <details className="nx-gm-health">
    <summary aria-label={`صحة التشغيل ${health.score} من 100 · ${label}`}>
      <NxDonut parts={[{ value: health.score, hue }, { value: 100 - health.score, hue: 'slate' }]} center={health.score} size={76} />
      <span className="nx-chip" data-hue={hue}>{label}</span>
    </summary>
    <NxCard title="صحة التشغيل">
      {health.reasons.length ? <ul>{health.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul> : <p>لا توجد أسباب خفّضت المؤشر.</p>}
    </NxCard>
  </details>
}

export function GenerationPulse({ data, branchFilter }: { data: OperationsData; branchFilter: string }) {
  const [module, setModule] = useState<'generation' | 'distribution'>('generation')
  const [detail, setDetail] = useState<PendingReport | null>(null)
  const branches = data.generation.filter(b => !branchFilter || b.branch_id === Number(branchFilter))
  const gen = module === 'generation'
  const comparison = gen ? branches.map(b => ({ id: b.branch_id, name: b.branch, value: b.generators.running, total: b.generators.total, date: b.fuel.as_of }))
    : data.distribution_comparison.filter(b => !branchFilter || b.id === Number(branchFilter))
  const [metric, setMetric] = useState<string | null>(null)
  const metricValue = (b: BranchPulse, key: string) => {
    if (key === 'مولدات تعمل') return b.generators.running ?? '—'
    if (key === 'مولدات للصيانة') return b.generators.maintenance_due
    if (key === 'وقود حرج') return b.fuel.days_left === null ? 'غير متاح' : b.fuel.days_left + ' يوم'
    if (key === 'حمل مرتفع') return b.load.peak_pct === null ? 'غير متاح' : b.load.peak_pct + '%'
    return reportStatus[b.report][0]
  }
  const counts = branches.reduce((total, branch) => ({
    running: total.running + (branch.generators.running ?? 0),
    reported: total.reported + Number(branch.generators.running !== null),
    generators: total.generators + branch.generators.total,
    due: total.due + branch.generators.maintenance_due,
    fuel: total.fuel + Number(branch.fuel.critical),
    load: total.load + Number(branch.load.over_safe),
    reports: total.reports + Number(branch.report === 'submitted' || branch.report === 'approved'),
  }), { running: 0, reported: 0, generators: 0, due: 0, fuel: 0, load: 0, reports: 0 })
  return <NxCard title="نبض التوليد والتوزيع" icon={<Zap size={18} />}>
    <>
      <div className="nx-report-compare">
        <div className="nx-gm-chips" role="group" aria-label="تقارير الفروع">{(['generation', 'distribution'] as const).map(key =>
          <button key={key} type="button" className="nx-chip" data-hue={module === key ? 'sky' : undefined} aria-pressed={module === key} onClick={() => setModule(key)}>{key === 'generation' ? 'تشغيل المولدات' : 'تغذية المناطق'}</button>)}</div>
        {comparison.map(({ id, name, value, total, date }) => {
          const chart = <><b>{name}</b><progress value={value ?? 0} max={total || 1} aria-label={gen ? 'المولدات العاملة' : 'المناطق المغذاة'} /><span>{value === null ? 'لم يصل تقرير' : value + ' من ' + total}{date && <small className="af-sub">{friendlyDate(date)}</small>}</span></>
          return date ? <button className="nx-chart-row" key={id} title="فتح تفاصيل التقرير" onClick={() => setDetail({ branch: name, branch_id: id, date, module, metrics: {} })}>{chart}</button>
            : <Link className="nx-chart-row" key={id} to={`/branches/${id}`}>{chart}</Link>
        })}
        {!comparison.length && <p>لا توجد فروع مفعّلة لهذا التقرير ضمن الاختيار.</p>}
      </div>
      {detail && <PendingReportDialog report={detail} close={() => setDetail(null)} />}
      <div className="nx-stats nx-gm-generation-stats">
        <button className="nx-stat-link" type="button" onClick={() => setMetric('مولدات تعمل')}> <NxStat icon={<Zap size={17} />} label="مولدات تعمل" value={counts.reported ? counts.running : '—'} unit={`من ${counts.generators}`} hue="mint" /></button>
        <button className="nx-stat-link" type="button" onClick={() => setMetric('مولدات للصيانة')}> <NxStat icon={<Wrench size={17} />} label="مولدات للصيانة" value={counts.due} hue="amber" /></button>
        <button className="nx-stat-link" type="button" onClick={() => setMetric('وقود حرج')}> <NxStat icon={<Fuel size={17} />} label="وقود حرج" value={counts.fuel} hue="rose" /></button>
        <button className="nx-stat-link" type="button" onClick={() => setMetric('حمل مرتفع')}> <NxStat icon={<GaugeIcon size={17} />} label="حمل مرتفع" value={counts.load} hue="amber" /></button>
        <button className="nx-stat-link" type="button" onClick={() => setMetric('تقارير اليوم')}> <NxStat icon={<ClipboardList size={17} />} label="تقارير اليوم" value={counts.reports} unit={`من ${branches.length}`} hue="sky" /></button>
      </div>
      {metric && <Dialog title={metric} open onClose={() => setMetric(null)}><ul className="nx-timeline">{branches.map(b => <li key={b.branch_id}><BranchLink id={b.branch_id} name={b.branch} /><b>{metricValue(b, metric)}</b></li>)}</ul></Dialog>}
      <div className="nx-gm-branches">
        {branches.map(branch => <BranchOperations key={branch.branch_id} branch={branch} thresholds={data.thresholds} />)}
      </div>
    </>
  </NxCard>
}

function BranchOperations({ branch, thresholds }: { branch: BranchPulse; thresholds: OperationsData['thresholds'] }) {
  const { generators, fuel, load, distribution } = branch
  const warning = fuel.critical || load.over_safe || branch.anomalies.length > 0
  const fuelHue = fuel.critical ? 'rose' : fuel.days_left !== null && fuel.days_left < thresholds.fuel_watch ? 'amber' : 'mint'
  return <article className="nx-card nx-gm-branch" data-warning={warning || undefined}>
    <h4><BranchLink id={branch.branch_id} name={branch.branch} /></h4>
    <div className="nx-gm-chips">
      <ReportStatus name="التوليد" status={branch.report} />
      {distribution.enabled && <ReportStatus name="التوزيع" status={distribution.report} />}
    </div>
    <div className="nx-gm-chips" aria-label="المولدات">
      <span className="nx-chip nx-chip-dot" data-hue="mint">عاملة {generators.running ?? '—'}</span>
      <span className="nx-chip nx-chip-dot" data-hue="slate">متوقفة {generators.stopped ?? '—'}</span>
      <span className="nx-chip nx-chip-dot" data-hue="amber">تحتاج إلى صيانة {generators.maintenance_due}</span>
    </div>
    <div className="nx-gm-branch-metrics">
      <div>
        <b>الوقود</b>
        <p>{fuel.days_left === null ? 'مدة الكفاية غير متاحة' : `يكفي ${fuel.days_left} يوم`}</p>
        {fuel.days_left !== null && <meter className="nx-gm-fuel" data-hue={fuelHue} min={0} max={thresholds.fuel_watch} value={Math.min(fuel.days_left, thresholds.fuel_watch)} aria-label="أيام كفاية الوقود" />}
        {fuel.litres !== null && <small>{fuel.litres} لتر{fuel.as_of && ` · ${friendlyDate(fuel.as_of)}`}</small>}
        {distribution.zones_supplied !== null && <p>غُذّيت {distribution.zones_supplied} من {distribution.zones_total} مناطق{distribution.supply_hours_avg !== null && ` · ${distribution.supply_hours_avg} ساعة بالمتوسط`}</p>}
      </div>
      <Gauge value={load.peak_pct} label="ذروة الحمل" detail={load.worst_generator ?? undefined}
        size="sm" warn={thresholds.safe_load} danger={thresholds.safe_load} displayValue={load.peak_pct === null ? '—' : `${load.peak_pct}%`} />
    </div>
    {branch.anomalies.map(item => <p className="nx-gm-anomaly" key={item.kind} data-hue="rose"><AlarmClock size={15} /> {item.text}</p>)}
  </article>
}

function BranchLink({ id, name }: { id: number; name: string }) {
  return <Link className="nx-gm-branch-link" to={`/branches/${id}`}>{name}<ChevronLeft size={14} aria-hidden="true" /></Link>
}

const segments = [['done', 'مكتملة', 'mint'], ['active', 'قيد التنفيذ', 'sky'], ['waiting', 'معلّقة', 'slate'], ['late', 'متأخرة', 'rose']] as const
export function TasksBrief({ data }: { data: OperationsData['tasks'] }) {
  const { totals, by_branch: branches, load, hotspot } = data
  const taskCount = (branch: Counts) => branch.open + branch.done_today
  const maxTasks = Math.max(1, ...branches.map(taskCount))
  return <NxCard title="ملخص المهام الميدانية" icon={<ClipboardList size={18} />}>
    <div className="nx-gm-chips">
      <span className="nx-chip">معلّقة {totals.open - totals.in_progress}</span>
      <span className="nx-chip" data-hue="sky">قيد التنفيذ {totals.in_progress}</span>
      <span className="nx-chip" data-hue="mint">أُنجزت اليوم {totals.done_today}</span>
      <span className="nx-chip" data-hue="rose">متأخرة {totals.overdue}</span>
    </div>
    <div className="nx-gm-task-bars">
      {branches.map(branch => <div key={branch.branch_id}>
        <BranchLink id={branch.branch_id} name={branch.branch} />
        <Link to={`/branches/${branch.branch_id}`} className="nx-gm-task-bar" aria-label={segments.map(([key, label]) => `${label} ${branch.segments[key]}`).join('، ')}>
          {segments.map(([key, label, hue]) => branch.segments[key] > 0 && <span key={key} data-hue={hue} style={{ width: `${(branch.segments[key] / maxTasks) * 100}%` }} title={`${label} ${branch.segments[key]}`} />)}
        </Link>
        <b className="num" aria-label={`${taskCount(branch)} مهام`}>{taskCount(branch)}</b>
      </div>)}
    </div>
    <div className="nx-gm-chips">{segments.map(([key, label, hue]) => <span className="nx-chip nx-chip-dot" data-hue={hue} key={key}>{label}</span>)}</div>
    <p>{load.busiest && `أكثر فني ضغطاً: ${load.busiest.name} (${load.busiest.open} مهام) · `}{load.idle_technicians} فنيين حاضرين بلا مهام</p>
    {hotspot && <p>أعلى تركّز للمهام في {hotspot.zone} · {hotspot.open} مهام مفتوحة</p>}
  </NxCard>
}

export function Exceptions({ data, onPerson }: { data: OperationsData['exceptions']; onPerson(id: number): void }) {
  const groups = [['late_repeat', 'تأخر متكرر'], ['early', 'خروج مبكر'], ['incomplete', 'سجلات غير مكتملة'], ['absent_streak', 'غياب متتالٍ']] as const
  return <NxCard title="استثناءات الحضور" icon={<AlarmClock size={18} />}>
    <p>في مهمة خارجية الآن · {data.in_field}</p>
    {groups.map(([key, title]) => <section className="nx-gm-exception" key={key}>
      <h4>{title} <span className="nx-chip">{data[key].total}</span></h4>
      {data[key].people.map(person => <button className="nx-gm-person" type="button" key={person.user_id} onClick={() => onPerson(person.user_id)}>
        <NxAvatar name={person.name} size={28} /> <span>{person.name}</span>{person.times !== undefined && <span className="nx-chip">{person.times}</span>}
      </button>)}
      {data[key].total > data[key].people.length && <small>و {data[key].total - data[key].people.length} آخرون</small>}
    </section>)}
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
          <a className="nx-trend-detail" href={key === 'attendance_on_time' ? '#gm-attendance' : key === 'task_close_minutes' ? '#gm-tasks' : '#gm-generation'}>{label}<ChevronLeft size={14}/></a>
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
