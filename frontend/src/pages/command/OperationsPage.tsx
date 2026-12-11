import { ArrowRight, Building2, ChevronLeft, Droplet, Gauge, LayoutGrid, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { describeDay } from '../../lib/dates'
import { formatNumber } from '../../lib/format'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { useLoad } from '../../lib/useLoad'
import { ErrorBanner } from '../../ui/Field'
import { Loading } from '../../ui/PageHead'
import { OperationsContext, type Operations } from '../dashboard/data'
import { DailyBars, FuelCard, LoadGauge, MonthRing, UsageChart } from '../dashboard/HomeCharts'
import { OpsChart, type ChartPoint } from './OpsChart'
import { OpsExport, type SheetRows } from './OpsExport'
import { OpsZones, type ZoneLine } from './OpsZones'

interface Day { date: string; generation: number | null; distribution: number | null; fuel_liters: number | null; peak_load_pct: number | null }
interface BranchRow {
  id: number; name: string; generation_enabled: boolean; distribution_enabled: boolean; generators: number; days: Day[]
  totals: { generation: number; distribution: number; fuel_liters: number; avg_peak_load_pct: number | null; reported_days: number }
}
interface Overview { units: { generation: string; distribution: string }; from: string; to: string; branches: BranchRow[] }

type Range = 7 | 14 | 30 | 90
type Metric = 'generation' | 'distribution' | 'fuel' | 'efficiency' | 'peak'
const METRICS: Array<[Metric, string, string]> = [
  ['generation', 'التوليد', 'ك.و.س'], ['distribution', 'التوزيع', 'ك.و.س'], ['fuel', 'السولار', 'لتر'],
  ['efficiency', 'كفاءة السولار', 'ك.و.س/لتر'], ['peak', 'ذروة الحمل', '%'],
]
const RANGES: Range[] = [7, 14, 30, 90]

const fmt = (n: number | null | undefined, digits = 0) => n == null ? '—' : digits ? n.toFixed(digits) : formatNumber(Math.round(n))
const shortDate = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}`
const sum = (list: Array<number | null>) => { const v = list.filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null }
const avg = (list: Array<number | null>) => { const v = list.filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null }

/** One day's value of a metric; efficiency needs both the energy and the diesel of that day. */
function dayValue(d: Day, m: Metric): number | null {
  if (m === 'generation') return d.generation
  if (m === 'distribution') return d.distribution
  if (m === 'fuel') return d.fuel_liters
  if (m === 'peak') return d.peak_load_pct
  return d.generation != null && d.fuel_liters ? d.generation / d.fuel_liters : null
}
/** A whole period's value: totals for quantities, a ratio of totals for efficiency, an average for the peak. */
function periodValue(days: Day[], m: Metric): number | null {
  if (m === 'efficiency') {
    const g = sum(days.map((d) => (d.fuel_liters ? d.generation : null))), f = sum(days.map((d) => (d.generation != null ? d.fuel_liters : null)))
    return g != null && f ? g / f : null
  }
  if (m === 'peak') return avg(days.map((d) => d.peak_load_pct))
  return sum(days.map((d) => dayValue(d, m)))
}
/** All branches added up, day by day. */
function companyDays(rows: BranchRow[]): Day[] {
  const base = rows[0]?.days ?? []
  return base.map((d, i) => {
    const col = rows.map((r) => r.days[i]).filter((x): x is Day => !!x)
    return { date: d.date, generation: sum(col.map((x) => x.generation)), distribution: sum(col.map((x) => x.distribution)), fuel_liters: sum(col.map((x) => x.fuel_liters)), peak_load_pct: avg(col.map((x) => x.peak_load_pct)) }
  })
}
const toPoints = (days: Day[]): ChartPoint[] => days.map((d) => ({ date: d.date, generation: d.generation, distribution: d.distribution }))

/** A small area line of a metric over the period; a day without a report breaks the line. */
function Spark({ values }: { values: Array<number | null> }) {
  const w = 120, h = 38, max = Math.max(1, ...values.map((v) => v ?? 0)), n = values.length
  const x = (i: number) => (n <= 1 ? w / 2 : (i / (n - 1)) * w), y = (v: number) => h - 3 - (v / max) * (h - 8)
  const segs: number[][] = []
  values.forEach((v, i) => { if (v == null) return; if (i === 0 || values[i - 1] == null) segs.push([]); segs[segs.length - 1]!.push(i) })
  return <svg className="op-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
    {segs.map((s, k) => <g key={k}>
      <path className="op-spark-a" d={`M${x(s[0]!)},${h} ${s.map((i) => `L${x(i)},${y(values[i]!)}`).join(' ')} L${x(s[s.length - 1]!)},${h}Z`} />
      <path className="op-spark-l" d={s.map((i, j) => `${j ? 'L' : 'M'}${x(i)},${y(values[i]!)}`).join(' ')} />
    </g>)}
  </svg>
}

/** The four figures of the period, in the branch home's card style. */
function Figures({ days }: { days: Day[] }) {
  const cards: Array<[Metric, string, ReactNode, string]> = [
    ['generation', 'التوليد', <Zap size={16} />, 'ك.و.س'],
    ['distribution', 'التوزيع', <LayoutGrid size={16} />, 'ك.و.س'],
    ['fuel', 'السولار المستهلك', <Droplet size={16} />, 'لتر'],
    ['efficiency', 'كفاءة السولار', <Gauge size={16} />, 'ك.و.س لكل لتر'],
  ]
  const reported = days.filter((d) => d.generation != null).length
  return <section className="op-figs" aria-label="أرقام المدة">
    {cards.map(([m, label, icon, unit]) => {
      const total = periodValue(days, m)
      const perDay = m === 'efficiency' ? null : reported && total != null ? total / reported : null
      return <article key={m} className="op-fig" data-series={m}>
        <span className="op-fig-l">{icon}{label}</span>
        <b className="num">{fmt(total, m === 'efficiency' ? 2 : 0)}<small>{unit}</small></b>
        <Spark values={days.map((d) => dayValue(d, m))} />
        <span className="op-fig-f">{m === 'efficiency' ? 'كم كيلوواط ساعة ينتجه كل لتر' : perDay != null ? <>المعدّل اليومي <b className="num">{fmt(perDay)}</b></> : 'لا تقارير في المدة'}</span>
      </article>
    })}
  </section>
}

/** Every branch on one scale for the chosen metric, largest first. */
function Compare({ rows, metric, onOpen }: { rows: BranchRow[]; metric: Metric; onOpen(id: number): void }) {
  const unit = METRICS.find((m) => m[0] === metric)![2]
  const list = rows.map((r) => ({ r, v: periodValue(r.days, metric) })).sort((a, b) => (b.v ?? -1) - (a.v ?? -1))
  const max = Math.max(1, ...list.map((x) => x.v ?? 0))
  const total = metric === 'efficiency' || metric === 'peak' ? null : list.reduce((a, x) => a + (x.v ?? 0), 0)
  return <ol className="op-rank" data-series={metric}>
    {list.map(({ r, v }, i) => <li key={r.id}>
      <button type="button" onClick={() => onOpen(r.id)} aria-label={`${r.name}: ${fmt(v, metric === 'efficiency' ? 2 : 0)} ${unit}، افتح صفحة الفرع`}>
        <span className="op-rank-n num">{i + 1}</span>
        <span className="op-rank-name">{r.name}</span>
        <span className="op-rank-bar"><i style={{ width: `${v == null ? 0 : Math.max(2, (v / max) * 100)}%` }} /></span>
        <span className="op-rank-v num">{v == null ? 'لا تقارير' : <>{fmt(v, metric === 'efficiency' ? 2 : 0)} <small>{unit}</small></>}</span>
        <span className="op-rank-s num">{total && v != null ? `${Math.round((v / total) * 100)}%` : ''}</span>
        <ChevronLeft size={15} className="op-go" aria-hidden="true" />
      </button>
    </li>)}
  </ol>
}

/** Branches × days: the colour deepens with the value, so a weak day or branch stands out at a glance. */
function DayGrid({ rows, metric, onOpen }: { rows: BranchRow[]; metric: Metric; onOpen(id: number): void }) {
  const unit = METRICS.find((m) => m[0] === metric)![2]
  const days = rows[0]?.days ?? []
  const values = rows.flatMap((r) => r.days.map((d) => dayValue(d, metric))).filter((v): v is number => v != null)
  const lo = values.length ? Math.min(...values) : 0, hi = values.length ? Math.max(...values) : 1
  const share = (v: number) => (hi > lo ? (v - lo) / (hi - lo) : 1)
  return <div className="op-grid-wrap" data-series={metric} tabIndex={0} role="region" aria-label="مقارنة الفروع يوماً بيوم، قابلة للتمرير">
    <table className="op-grid">
      <thead><tr><th scope="col">الفرع</th>{days.map((d) => <th key={d.date} scope="col"><span>{describeDay(d.date).weekday}</span><span className="num">{shortDate(d.date)}</span></th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}>
        <th scope="row"><button type="button" onClick={() => onOpen(r.id)}>{r.name}<ChevronLeft size={13} aria-hidden="true" /></button></th>
        {r.days.map((d) => {
          const v = dayValue(d, metric)
          const a = v == null ? 0 : 0.14 + share(v) * 0.86
          return <td key={d.date} data-empty={v == null || undefined} data-deep={a > 0.55 || undefined} style={v == null ? undefined : { '--a': `${a}` } as React.CSSProperties}
            title={`${r.name} · ${describeDay(d.date).weekday} ${shortDate(d.date)}: ${v == null ? 'لا تقرير' : `${fmt(v, metric === 'efficiency' ? 2 : 0)} ${unit}`}`}>
            <span className="num">{v == null ? '—' : fmt(v, metric === 'efficiency' ? 1 : 0)}</span>
          </td>
        })}
      </tr>)}</tbody>
    </table>
  </div>
}

function MetricPick({ metric, onPick }: { metric: Metric; onPick(m: Metric): void }) {
  return <div className="hc-seg op-seg" role="group" aria-label="المقياس">
    {METRICS.map(([m, label]) => <button key={m} type="button" className={metric === m ? 'on' : ''} aria-pressed={metric === m} onClick={() => onPick(m)}>{label}</button>)}
  </div>
}

function AllBranches({ data, onOpen }: { data: Overview; onOpen(id: number): void }) {
  const [metric, setMetric] = useState<Metric>('generation')
  const company = useMemo(() => companyDays(data.branches), [data.branches])
  return <>
    <Figures days={company} />
    <article className="hc-card op-card">
      <div className="hc-h"><div className="hc-titles"><h2>التوليد والتوزيع يوماً بيوم · كل الفروع</h2><small>مجموع الفروع التسعة لكل يوم · مرّر المؤشر على الرسم لرؤية قيم اليوم</small></div>
        <span className="grow" /><span className="op-legend"><span data-series="generation"><i />التوليد</span><span data-series="distribution"><i />التوزيع</span></span></div>
      <div className="nx"><OpsChart points={toPoints(company)} units={data.units} height={260} /></div>
    </article>
    <article className="hc-card op-card">
      <div className="hc-h"><div className="hc-titles"><h2>مقارنة الفروع</h2><small>مرتّبة من الأعلى · اضغط على أي فرع لفتح صفحته</small></div><span className="grow" /><MetricPick metric={metric} onPick={setMetric} /></div>
      <Compare rows={data.branches} metric={metric} onOpen={onOpen} />
    </article>
    <article className="hc-card op-card">
      <div className="hc-h"><div className="hc-titles"><h2>الفروع يوماً بيوم</h2><small>كلما غمق اللون زادت القيمة (من أقل يوم إلى أعلى يوم في المدة) · الشرطة تعني لا تقرير</small></div><span className="grow" /><MetricPick metric={metric} onPick={setMetric} /></div>
      <DayGrid rows={data.branches} metric={metric} onOpen={onOpen} />
    </article>
  </>
}

/** One branch: its figures, then exactly the charts its manager sees on the home page. */
function OneBranch({ row, units, onBack, onZones }: { row: BranchRow; units: Overview['units']; onBack(): void; onZones(date: string, zones: ZoneLine[]): void }) {
  const home = useLoad<Operations & { branch: { id: number; name: string } }>(`/command/branches/${row.id}/home`)
  return <>
    <header className="op-branch-h">
      <button type="button" className="op-back" onClick={onBack}><ArrowRight size={16} /> كل الفروع</button>
      <div><h2><Building2 size={20} /> فرع {row.name}</h2>
        <small><span className="num">{row.generators}</span> مولدات · تقارير التوليد في المدة <span className="num">{row.totals.reported_days}</span> من <span className="num">{row.days.length}</span> يوماً
          {!row.distribution_enabled && ' · التوزيع غير مفعّل'}</small></div>
    </header>
    <Figures days={row.days} />
    <article className="hc-card op-card">
      <div className="hc-h"><div className="hc-titles"><h2>التوليد والتوزيع يوماً بيوم</h2><small>مرّر المؤشر على الرسم لرؤية قيم اليوم</small></div>
        <span className="grow" /><span className="op-legend"><span data-series="generation"><i />التوليد</span>{row.distribution_enabled && <span data-series="distribution"><i />التوزيع</span>}</span></div>
      <div className="nx"><OpsChart points={toPoints(row.distribution_enabled ? row.days : row.days.map((d) => ({ ...d, distribution: null })))} units={units} height={240} /></div>
    </article>
    {row.distribution_enabled && <OpsZones branchId={row.id} days={row.days.filter((d) => d.distribution != null).map((d) => d.date)} onLoaded={onZones} />}
    <ErrorBanner text={home.error} />
    {!home.data ? <Loading /> : <OperationsContext.Provider value={home.data}>
      <div className="home branch-manager-home op-home">
        <div className="hc-main"><UsageChart /><LoadGauge /></div>
        <div className="hc-two"><DailyBars /><MonthRing /></div>
        <FuelCard />
      </div>
    </OperationsContext.Provider>}
  </>
}

/** The general manager's generation and distribution: all branches compared, or one branch in full. */
export function OperationsPage() {
  useDocumentTitle('التوليد والتوزيع')
  const [params, setParams] = useSearchParams()
  const range = (RANGES.find((r) => String(r) === params.get('days')) ?? 14) as Range
  const branchId = Number(params.get('branch')) || null
  const set = (key: string, value: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (value === null) n.delete(key); else n.set(key, value); return n }, { replace: false })
  const overview = useLoad<Overview>(`/command/operations-overview?days=${range}`)
  const row = overview.data?.branches.find((b) => b.id === branchId) ?? null
  const open = (id: number | null) => { set('branch', id === null ? null : String(id)); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const pageRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLElement>(null)
  const zones = useRef<{ date: string; list: ZoneLine[] } | null>(null)
  // The chosen branch's tab slides into view, so the header keeps up when moving between branches.
  useEffect(() => { tabsRef.current?.querySelector('[aria-current]')?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }) }, [branchId, overview.data])
  useEffect(() => { zones.current = null }, [branchId])
  const dayRows = (r: BranchRow) => r.days.map((d) => [d.date, d.generation, d.distribution, d.fuel_liters, d.generation != null && d.fuel_liters ? Math.round((d.generation / d.fuel_liters) * 100) / 100 : null, d.peak_load_pct])
  const dayHead = ['اليوم', 'التوليد (ك.و.س)', 'التوزيع (ك.و.س)', 'السولار (لتر)', 'الكفاءة (ك.و.س/لتر)', 'ذروة الحمل %']
  const exportSheets = (): SheetRows[] => {
    const list = overview.data?.branches ?? []
    if (row) {
      const out: SheetRows[] = [{ title: `فرع ${row.name}`, headers: dayHead, rows: dayRows(row) }]
      if (zones.current) out.push({ title: `مناطق ${zones.current.date}`, headers: ['المنطقة', 'ساعات التغذية', 'الوصل والفصل'],
        rows: zones.current.list.map((z) => [z.zone, z.supplied ? z.hours : 'بدون تغذية', z.runs.map((x) => `وصل ${x.on || '—'} · فصل ${x.off || '—'}`).join(' / ') || '—']) })
      return out
    }
    return [
      { title: 'ملخص الفروع', headers: ['الفرع', 'التوليد (ك.و.س)', 'التوزيع (ك.و.س)', 'السولار (لتر)', 'الكفاءة', 'متوسط ذروة الحمل %', 'أيام التقارير'],
        rows: list.map((b) => [b.name, Math.round(b.totals.generation), Math.round(b.totals.distribution), Math.round(b.totals.fuel_liters),
          b.totals.fuel_liters ? Math.round((b.totals.generation / b.totals.fuel_liters) * 100) / 100 : null, b.totals.avg_peak_load_pct, b.totals.reported_days]) },
      ...list.map((b) => ({ title: b.name, headers: dayHead, rows: dayRows(b) })),
    ]
  }

  return <div className="op-page" ref={pageRef}>
    <header className="op-hero">
      <div className="op-hero-t">
        <h1>التوليد والتوزيع</h1>
        <p>{row ? `فرع ${row.name} كما يراه مدير الفرع، مع أرقام المدة.` : 'كل الفروع معاً، ومقارنة بينها بالأرقام وبالأيام. اختر فرعاً لرؤية صفحته كاملة.'}</p>
      </div>
      <div className="op-hero-tools">
      <OpsExport name={row ? `التوليد والتوزيع · فرع ${row.name}` : 'التوليد والتوزيع · كل الفروع'} sheets={exportSheets} page={pageRef} />
      <div className="hc-seg op-seg" role="group" aria-label="المدة">
        {RANGES.map((r) => <button key={r} type="button" className={range === r ? 'on' : ''} aria-pressed={range === r} onClick={() => set('days', r === 14 ? null : String(r))}>{r === 90 ? '3 أشهر' : `${r} يوماً`}</button>)}
      </div>
      </div>
    </header>
    <nav className="op-tabs" aria-label="الفروع" ref={tabsRef}>
      <button type="button" aria-current={!branchId || undefined} onClick={() => open(null)}>كل الفروع</button>
      {overview.data?.branches.map((b) => <button key={b.id} type="button" aria-current={b.id === branchId || undefined} onClick={() => open(b.id)}>
        <i data-on={b.totals.reported_days > 0 || undefined} aria-hidden="true" />{b.name}</button>)}
    </nav>
    <ErrorBanner text={overview.error} />
    {!overview.data ? <Loading /> : row ? <OneBranch key={row.id} row={row} units={overview.data.units} onBack={() => open(null)} onZones={(date, list) => { zones.current = { date, list } }} />
      : <AllBranches data={overview.data} onOpen={open} />}
  </div>
}
