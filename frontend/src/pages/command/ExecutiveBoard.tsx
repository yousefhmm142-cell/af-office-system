import { LogOut, AlarmClock, ArrowDownUp, BadgeCheck, CalendarCheck, ChevronLeft, CircleCheckBig, ClipboardList, Fuel, Gauge, LayoutGrid, LineChart, ListTodo, Rows3, Sparkles, Trophy, UserX, Users, Zap } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import type { Hue } from '../../ui/nx'
import type { Row } from './CommandCenter'
import { BranchCard, BranchOperationsDialog, Exceptions, TasksBrief, type BranchPulse, type OperationsData } from './Operations'
import { OpsChart, chartNumber, type ChartPoint } from './OpsChart'
import { StaffPerformance } from './StaffPerformance'

type Tab = 'attendance' | 'tasks' | 'team' | 'exceptions' | 'trends'
type Attention = { key: string; n: number; label: string; hint: string; hue: Hue; icon: ReactNode; go(): void }
type SortKey = 'state' | 'attendance' | 'generation' | 'load' | 'tasks'

const isIn = (r: Row) => r.state === 'present' || r.state === 'late' || r.state === 'left'
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null)
const last = (s: ChartPoint[] | undefined, k: 'generation' | 'distribution') => s?.findLast((p) => p[k] !== null)?.[k] ?? null
const REPORT: Record<string, [string, Hue]> = { none: ['لم يصل', 'slate'], draft: ['مسودة', 'slate'], submitted: ['بانتظار الاعتماد', 'amber'], approved: ['معتمد', 'mint'], returned: ['أُعيد للتعديل', 'rose'] }

/** Sum the branches' daily series into one company line; a day stays empty only when no branch reported. */
/** Drop trailing days with no report at all, so a chart ends at the last reported day instead of trailing off empty. */
function trimTail(points: ChartPoint[]): ChartPoint[] {
  let end = points.length
  while (end > 0 && points[end - 1]!.generation == null && points[end - 1]!.distribution == null) end--
  return points.slice(0, end)
}

function companySeries(list: BranchPulse[]): ChartPoint[] {
  const base = list.find((b) => b.series?.length)?.series
  if (!base) return []
  return trimTail(base.map((p, i) => {
    const sum = (k: 'generation' | 'distribution') => {
      const v = list.map((b) => b.series?.[i]?.[k]).filter((x): x is number => x != null)
      return v.length ? v.reduce((a, b) => a + b, 0) : null
    }
    return { ...p, generation: sum('generation'), distribution: sum('distribution') }
  }))
}

/**
 * The general manager's board, in the order a manager thinks:
 * what needs me now → the four numbers of the day → how each branch is doing → my decisions → the details, one tab at a time.
 */
export function ExecutiveBoard({ gm, rows, branches, decisions, attendance, side, trends, onPerson, tv = false }: {
  gm: OperationsData; rows: Row[]; branches: Array<{ id: number; name: string }>; decisions: number
  attendance: ReactNode; side: ReactNode; trends: ReactNode; onPerson(id: number): void; tv?: boolean
}) {
  const [params, setParams] = useSearchParams()
  const tab = (['attendance', 'tasks', 'team', 'exceptions', 'trends'] as const).find((t) => t === params.get('view')) ?? 'attendance'
  const setTab = (t: Tab) => setParams((p) => { const n = new URLSearchParams(p); if (t === 'attendance') n.delete('view'); else n.set('view', t); return n }, { replace: true })
  const [opened, setOpened] = useState<BranchPulse | null>(null)
  // A table reads nine branches at a glance on a wide screen; cards suit a phone. The manager's own choice wins.
  const [branchView, setBranchView] = useState<'cards' | 'table'>(() => {
    try { const saved = localStorage.getItem('ex-branch-view'); if (saved === 'cards' || saved === 'table') return saved } catch { /* private mode */ }
    return window.matchMedia('(min-width: 900px)').matches ? 'table' : 'cards'
  })
  const pickView = (v: 'cards' | 'table') => { setBranchView(v); try { localStorage.setItem('ex-branch-view', v) } catch { /* private mode */ } }
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'state', desc: true })

  const go = (id: string, t?: Tab) => {
    if (t) setTab(t)
    window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40)
  }

  // ——— the day in numbers ———
  const expected = rows.filter((r) => r.state !== 'off' && r.state !== 'leave').length
  const present = rows.filter(isIn).length
  const late = rows.filter((r) => (r.day?.late_minutes ?? 0) > 0).length
  const leftCount = rows.filter((r) => r.state === 'left').length
  const missing = rows.filter((r) => r.state === 'absent' || r.state === 'not_yet').length
  const attendancePct = pct(present, expected)
  const attHue: Hue = attendancePct === null ? 'slate' : attendancePct >= 80 ? 'mint' : attendancePct >= 50 ? 'amber' : 'rose'
  const series = useMemo(() => companySeries(gm.generation), [gm.generation])
  const units = gm.generation.find((b) => b.units)?.units ?? { generation: '', distribution: '' }
  const genNow = last(series, 'generation'), distNow = last(series, 'distribution')
  const lastDay = series.findLast((p) => p.generation !== null)?.date
  const gens = gm.generation.reduce((t, b) => ({ total: t.total + b.generators.total, running: t.running + (b.generators.running ?? 0), reported: t.reported || b.generators.running !== null, due: t.due + b.generators.maintenance_due }), { total: 0, running: 0, reported: false, due: 0 })
  const tasks = gm.tasks.totals

  // ——— what needs the manager now, most urgent first ———
  const noReport = gm.generation.filter((b) => b.report === 'none')
  const attention: Attention[] = ([
    { key: 'decisions', n: decisions, label: 'قرارات تنتظرك', hint: 'إجازات ودفعات وتقارير', hue: 'rose', icon: <BadgeCheck size={18} />, go: () => go('ex-decisions') },
    { key: 'fuel', n: gm.generation.filter((b) => b.fuel.critical).length, label: 'فروع وقودها حرج', hint: 'يكفي أقل من المعتاد', hue: 'rose', icon: <Fuel size={18} />, go: () => go('ex-branches') },
    { key: 'load', n: gm.generation.filter((b) => b.load.over_safe).length, label: 'حمل فوق الآمن', hint: 'مولدات تحت ضغط', hue: 'amber', icon: <Gauge size={18} />, go: () => go('ex-branches') },
    { key: 'overdue', n: tasks.overdue, label: 'مهام متأخرة', hint: 'تجاوزت وقتها المتوقع', hue: 'amber', icon: <ListTodo size={18} />, go: () => go('ex-work', 'tasks') },
    { key: 'absent', n: gm.exceptions.absent_streak.total, label: 'غياب متتالٍ', hint: 'يومان فأكثر', hue: 'rose', icon: <UserX size={18} />, go: () => go('ex-work', 'exceptions') },
    { key: 'reports', n: noReport.length, label: 'تقارير التوليد لم تصل', hint: noReport.slice(0, 3).map((b) => b.branch).join('، ') + (noReport.length > 3 ? '…' : ''), hue: 'amber', icon: <ClipboardList size={18} />, go: () => go('ex-branches') },
  ] satisfies Attention[]).filter((a) => a.n > 0)

  // ——— one line per branch ———
  const table = useMemo(() => {
    const list = branches.map((b) => {
      const pulse = gm.generation.find((g) => g.branch_id === b.id) ?? null
      const t = gm.tasks.by_branch.find((x) => x.branch_id === b.id) ?? null
      const mine = rows.filter((r) => r.user.branch_id === b.id)
      const exp = mine.filter((r) => r.state !== 'off' && r.state !== 'leave').length
      const inn = mine.filter(isIn).length
      const reasons: string[] = []
      if (pulse?.fuel.critical) reasons.push('وقود حرج')
      if (pulse?.load.over_safe) reasons.push('حمل فوق الآمن')
      if (pulse?.anomalies.length) reasons.push(...pulse.anomalies.map((a) => a.text))
      if ((t?.overdue ?? 0) > 0) reasons.push(`${t!.overdue} مهام متأخرة`)
      if (pulse?.report === 'none') reasons.push('تقرير التوليد لم يصل')
      const level = pulse?.fuel.critical || pulse?.load.over_safe ? 2 : reasons.length ? 1 : 0
      return { id: b.id, name: b.name, pulse, tasks: t, exp, inn, att: pct(inn, exp), gen: last(pulse?.series, 'generation'), reasons, level }
    })
    const v = (r: (typeof list)[number]): number => ({ state: r.level * 1000 + (r.reasons.length), attendance: r.att ?? -1, generation: r.gen ?? -1, load: r.pulse?.load.peak_pct ?? -1, tasks: r.tasks?.open ?? -1 })[sort.key]
    return list.sort((a, b) => (sort.desc ? v(b) - v(a) : v(a) - v(b)) || a.name.localeCompare(b.name, 'ar'))
  }, [branches, gm, rows, sort])
  const sortBy = (key: SortKey) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))
  const th = (key: SortKey, label: string) => <th scope="col" aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
    <button type="button" className="nx-tbl-sort" data-on={sort.key === key || undefined} onClick={() => sortBy(key)}>{label}<ArrowDownUp size={12} aria-hidden="true" /></button></th>

  const tabs: Array<[Tab, string, ReactNode, number?]> = [
    ['attendance', 'الحضور', <CalendarCheck size={16} />],
    ['tasks', 'المهام الميدانية', <ListTodo size={16} />],
    ['team', 'أداء الفريق', <Trophy size={16} />],
    ['exceptions', 'الاستثناءات', <AlarmClock size={16} />, (gm.exceptions.absent_streak.total + gm.exceptions.late_repeat.total) || undefined],
    ['trends', 'الاتجاهات', <LineChart size={16} />],
  ]

  return (
    <div className="ex" data-tv={tv || undefined}>
      {/* ① what needs me now */}
      <section className={`ex-attn${attention.length ? '' : ' ex-attn-calm'}`} aria-label="يحتاج انتباهك">
        {attention.length === 0 ? <p><CircleCheckBig size={20} /> كل شيء على ما يرام الآن، لا شيء ينتظرك.</p> : <>
          <span className="ex-attn-t"><Sparkles size={16} /> يحتاج انتباهك</span>
          <div className="ex-attn-list">{attention.map((a) => (
            <button key={a.key} type="button" className="ex-attn-item" data-hue={a.hue} onClick={a.go}>
              <span className="ex-attn-ico">{a.icon}</span>
              <span className="ex-attn-txt"><b><span className="num">{a.n}</span> {a.label}</b><small>{a.hint}</small></span>
              <ChevronLeft size={16} className="ex-go" aria-hidden="true" />
            </button>
          ))}</div>
        </>}
      </section>

      {/* ② the four numbers of the day */}
      <section className="ex-kpis" aria-label="أرقام اليوم">
        <button type="button" className="ex-kpi" onClick={() => go('ex-work', 'attendance')}>
          <span className="ex-kpi-h"><span className="ex-kpi-ico"><Users size={17} /></span>الحضور اليوم<ChevronLeft size={15} className="ex-go" aria-hidden="true" /></span>
          <span className="ex-kpi-main">
            <span className="ex-ring" data-hue={attHue} style={{ '--p': `${attendancePct ?? 0}` } as React.CSSProperties}><b className="num">{attendancePct ?? '—'}{attendancePct !== null && <small>%</small>}</b></span>
            <span className="ex-kpi-fig"><b className="num">{present}<small> / {expected}</small></b><small>حضروا من المتوقَّعين</small></span>
          </span>
          <span className="ex-kpi-foot"><span data-hue="amber"><i />متأخرون <b className="num">{late}</b></span><span data-hue="rose"><i />لم يحضروا <b className="num">{missing}</b></span></span>
        </button>

        <button type="button" className="ex-kpi ex-kpi-left" onClick={() => go('ex-work', 'attendance')}>
          <span className="ex-kpi-h"><span className="ex-kpi-ico"><LogOut size={17} /></span>سجّلوا انصراف<ChevronLeft size={15} className="ex-go" aria-hidden="true" /></span>
          <span className="ex-kpi-big"><b className="num">{leftCount}<small> / {present}</small></b><small>انصرفوا من الحاضرين</small></span>
          <span className="ex-kpi-foot"><span data-hue="mint"><i />ما زالوا في العمل <b className="num">{Math.max(0, present - leftCount)}</b></span></span>
        </button>

        <div className="ex-kpi ex-kpi-wide">
          <span className="ex-kpi-h"><span className="ex-kpi-ico"><Zap size={17} /></span>التوليد والتوزيع<small className="ex-kpi-note">آخر 14 يوماً · كل الفروع</small></span>
          <span className="ex-kpi-pair">
            <span data-series="generation"><small><i />التوليد{lastDay && ` · ${lastDay.slice(8)}/${lastDay.slice(5, 7)}`}</small><b className="num">{chartNumber(genNow)}</b><small>{units.generation}</small></span>
            <span data-series="distribution"><small><i />التوزيع</small><b className="num">{chartNumber(distNow)}</b><small>{units.distribution}</small></span>
          </span>
          {series.length > 0 ? <OpsChart compact height={70} points={series} units={units} /> : <small className="ex-muted">لا توجد تقارير بعد.</small>}
        </div>

        <button type="button" className="ex-kpi" onClick={() => go('ex-work', 'tasks')}>
          <span className="ex-kpi-h"><span className="ex-kpi-ico"><ListTodo size={17} /></span>المهام الميدانية<ChevronLeft size={15} className="ex-go" aria-hidden="true" /></span>
          <span className="ex-kpi-big"><b className="num">{tasks.open}</b><small>مفتوحة الآن</small></span>
          <span className="ex-tiles">
            <span data-hue="sky"><b className="num">{tasks.in_progress}</b><small>قيد التنفيذ</small></span>
            <span data-hue="slate"><b className="num">{Math.max(0, tasks.open - tasks.in_progress)}</b><small>معلّقة</small></span>
            <span data-hue="mint"><b className="num">{tasks.done_today}</b><small>أُنجزت اليوم</small></span>
            <span data-hue="rose"><b className="num">{tasks.overdue}</b><small>متأخرة</small></span>
          </span>
        </button>

        <button type="button" className="ex-kpi" onClick={() => go('ex-branches')}>
          <span className="ex-kpi-h"><span className="ex-kpi-ico"><Gauge size={17} /></span>المولدات<ChevronLeft size={15} className="ex-go" aria-hidden="true" /></span>
          <span className="ex-kpi-big"><b className="num">{gens.reported ? gens.running : '—'}<small> / {gens.total}</small></b><small>تعمل الآن</small></span>
          <span className="ex-bar" aria-hidden="true"><i style={{ width: `${gens.total && gens.reported ? (gens.running / gens.total) * 100 : 0}%` }} /></span>
          <span className="ex-kpi-foot"><span data-hue="amber"><i />للصيانة <b className="num">{gens.due}</b></span><span data-hue="rose"><i />وقود حرج <b className="num">{gm.generation.filter((b) => b.fuel.critical).length}</b></span></span>
        </button>
      </section>

      {/* ③ branches side by side, and ④ my decisions */}
      <div className="ex-split">
        <section className="ex-panel" id="ex-branches" aria-labelledby="ex-branches-t">
          <header className="ex-panel-h">
            <div><h2 id="ex-branches-t">الفروع</h2><small>اضغط على أي فرع لرؤية تشغيله بالتفصيل · الفروع التي تحتاج متابعة أولاً</small></div>
            <span className="ex-panel-tools">
              <span className="ex-legend" aria-hidden="true"><span data-series="generation"><i />توليد</span><span data-series="distribution"><i />توزيع</span></span>
              <span className="cc-seg ex-view" role="group" aria-label="طريقة العرض">
                <button type="button" aria-pressed={branchView === 'cards'} onClick={() => pickView('cards')}><LayoutGrid size={14} />بطاقات</button>
                <button type="button" aria-pressed={branchView === 'table'} onClick={() => pickView('table')}><Rows3 size={14} />جدول</button>
              </span>
            </span>
          </header>
          {branchView === 'cards' || tv ? <div className="nx-gm-branches ex-cards">
            {table.map(({ pulse: p }) => p && <BranchCard key={p.branch_id} branch={p} thresholds={gm.thresholds} onOpen={() => setOpened(p)} />)}
          </div> : <div className="nx-tbl-wrap"><table className="nx-tbl ex-branches">
            <thead><tr>
              {th('state', 'الفرع')}{th('attendance', 'الحضور')}{th('generation', 'التوليد · 14 يوماً')}{th('load', 'ذروة الحمل')}
              <th scope="col">الوقود</th>{th('tasks', 'المهام')}<th scope="col">تقارير اليوم</th><th scope="col" aria-label="فتح" />
            </tr></thead>
            <tbody>{table.map((b) => {
              const p = b.pulse
              const open = () => p && setOpened(p)
              const loadHue: Hue = p?.load.peak_pct == null ? 'slate' : p.load.over_safe ? 'rose' : p.load.peak_pct >= gm.thresholds.safe_load * .85 ? 'amber' : 'mint'
              const fuelHue: Hue = !p || p.fuel.days_left === null ? 'slate' : p.fuel.critical ? 'rose' : p.fuel.days_left < gm.thresholds.fuel_watch ? 'amber' : 'mint'
              return <tr key={b.id} className="nx-tbl-row" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter') open() }} title={b.reasons.join(' · ') || 'لا ملاحظات'}>
                <td><span className="ex-bname"><i className="ex-dot" data-level={b.level} /><b>{b.name}</b>{b.reasons.length > 0 && <small>{b.reasons[0]}{b.reasons.length > 1 ? ` +${b.reasons.length - 1}` : ''}</small>}</span></td>
                <td><span className="nx-tbl-meter"><span className="num"><b>{b.inn}</b>/{b.exp}</span><i><b style={{ width: `${b.att ?? 0}%` }} data-hue={(b.att ?? 0) >= 80 ? 'mint' : (b.att ?? 0) >= 50 ? 'amber' : 'rose'} /></i></span></td>
                <td><span className="ex-spark">{p?.series?.length ? <span className="ex-spark-c"><OpsChart compact height={34} points={trimTail(p.distribution.enabled ? p.series : p.series.map((x) => ({ ...x, distribution: null })))} units={p.units ?? units} /></span> : null}<b className="num">{chartNumber(b.gen)}</b></span></td>
                <td><span className="nx-chip ex-quiet" data-hue={loadHue}><span className="num">{p?.load.peak_pct == null ? '—' : `${p.load.peak_pct}%`}</span></span></td>
                <td><span className="nx-chip ex-quiet" data-hue={fuelHue}>{!p || p.fuel.days_left === null ? '—' : <><span className="num">{p.fuel.days_left}</span> يوم</>}</span></td>
                <td className="num">{b.tasks ? <>{b.tasks.open}{b.tasks.overdue > 0 && <small className="ex-late"> · {b.tasks.overdue} متأخرة</small>}</> : '—'}</td>
                <td><span className="ex-reps">{p && <><i data-hue={REPORT[p.report]![1]} title={`التوليد: ${REPORT[p.report]![0]}`}>ت</i>{p.distribution.enabled && <i data-hue={REPORT[p.distribution.report]![1]} title={`التوزيع: ${REPORT[p.distribution.report]![0]}`}>ز</i>}</>}</span></td>
                <td className="nx-tbl-act"><ChevronLeft size={16} className="ex-go" /></td>
              </tr>
            })}</tbody>
          </table></div>}
        </section>
        {!tv && <aside className="ex-side" id="ex-decisions" aria-label="ينتظر قرارك">{side}</aside>}
      </div>

      {/* ⑤ the details, one subject at a time */}
      {!tv && <section className="ex-work" id="ex-work">
        <div className="ex-tabs" role="tablist" aria-label="التفاصيل">
          {tabs.map(([key, label, icon, n]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
            {icon}<span>{label}</span>{n !== undefined && <em className="num">{n}</em>}
          </button>)}
        </div>
        <div className="ex-tab-body" role="tabpanel">
          {tab === 'attendance' && attendance}
          {tab === 'tasks' && <TasksBrief data={gm.tasks} />}
          {tab === 'team' && <StaffPerformance />}
          {tab === 'exceptions' && <Exceptions data={gm.exceptions} onPerson={onPerson} />}
          {tab === 'trends' && <div className="ex-trends">{trends}</div>}
        </div>
      </section>}

      {opened && <BranchOperationsDialog branch={opened} thresholds={gm.thresholds} onClose={() => setOpened(null)} />}
    </div>
  )
}
