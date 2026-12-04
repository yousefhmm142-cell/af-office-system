import { ArrowDownUp, Search, Trophy, Users, Wrench } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { useLoad } from '../../lib/useLoad'
import { NxAvatar, NxCard, NxEmpty } from '../../ui/nx'

interface Row {
  id: number; name: string; branch: string | null; job_title: string | null; technician: boolean
  tasks_done: number; tasks_open: number; tasks_cancelled: number; avg_minutes: number | null; present_days: number; late_days: number
}
type Sum = { count: number; tasks_done: number; tasks_open: number; present_days: number; late_days: number }
interface Data { days: number; technicians: Sum; employees: Sum; people: Row[] }
type Key = 'tasks_done' | 'tasks_open' | 'present_days' | 'late_days' | 'avg_minutes'

const COLS: Array<[Key, string]> = [['tasks_done', 'منجزة'], ['tasks_open', 'مفتوحة'], ['present_days', 'الحضور'], ['late_days', 'التأخير'], ['avg_minutes', 'دقيقة/مهمة']]

/** How technicians and employees performed lately, as one sortable table; every row opens the person's task log. */
export function StaffPerformance() {
  const [days, setDays] = useState(30)
  const [who, setWho] = useState<'tech' | 'staff'>('tech')
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: 'tasks_done', desc: true })
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const { data, error } = useLoad<Data>(`/command/staff-performance?days=${days}`)
  const go = useNavigate()
  const tech = who === 'tech'
  const sum = tech ? data?.technicians : data?.employees

  const rows = useMemo(() => {
    const list = (data?.people ?? []).filter((r) => r.technician === tech && (!q.trim() || r.name.includes(q.trim()) || (r.branch ?? '').includes(q.trim())))
    const v = (r: Row) => r[sort.key] ?? -1
    return list.sort((a, b) => (sort.desc ? v(b) - v(a) : v(a) - v(b)) || a.name.localeCompare(b.name, 'ar'))
  }, [data, tech, q, sort])
  const shown = all ? rows : rows.slice(0, 8)
  const top = Math.max(1, ...rows.map((r) => r.tasks_done))
  const sortBy = (key: Key) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'late_days' && key !== 'avg_minutes' }))

  return (
    <NxCard id="gm-staff" title="أداء الموظفين والفنيين" icon={<Trophy size={18} />} className="nx-tbl-card" action={
      <div className="cc-seg sm" role="radiogroup" aria-label="المدة">
        {[7, 30, 90].map((d) => <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => setDays(d)}><span className="num">{d}</span> يوماً</button>)}
      </div>}>
      {sum && <div className="nx-kpis">
        <span><small>نشِطون</small><b className="num">{sum.count}</b></span>
        <span data-hue="mint"><small>مهام منجزة</small><b className="num">{sum.tasks_done}</b></span>
        <span data-hue="sky"><small>مفتوحة</small><b className="num">{sum.tasks_open}</b></span>
        <span><small>أيام حضور</small><b className="num">{sum.present_days}</b></span>
        <span data-hue="amber"><small>أيام تأخير</small><b className="num">{sum.late_days}</b></span>
      </div>}
      <div className="nx-tbl-tools">
        <div className="cc-seg sm" role="radiogroup" aria-label="الفئة">
          <button type="button" role="radio" aria-checked={tech} onClick={() => setWho('tech')}><Wrench size={14} /> الفنيون</button>
          <button type="button" role="radio" aria-checked={!tech} onClick={() => setWho('staff')}><Users size={14} /> الموظفون</button>
        </div>
        <label className="nx-tbl-search"><Search size={15} aria-hidden="true" /><input type="search" placeholder="ابحث بالاسم أو الفرع" value={q} onChange={(e) => setQ(e.target.value)} aria-label="بحث في الأداء" /></label>
      </div>
      {error && <p className="banner danger">{error}</p>}
      {data && rows.length === 0 ? <NxEmpty icon={<Users size={24} />} title="لا نشاط في هذه المدة" /> : (
        <div className="nx-tbl-wrap"><table className="nx-tbl">
          <thead><tr>
            <th scope="col" className="nx-tbl-rank">#</th><th scope="col">الاسم</th>
            {COLS.map(([k, l]) => <th key={k} scope="col" aria-sort={sort.key === k ? (sort.desc ? 'descending' : 'ascending') : undefined}>
              <button type="button" className="nx-tbl-sort" data-on={sort.key === k || undefined} onClick={() => sortBy(k)}>{l}<ArrowDownUp size={12} aria-hidden="true" /></button></th>)}
          </tr></thead>
          <tbody>{shown.map((r, i) => (
            <tr key={r.id} className="nx-tbl-row" tabIndex={0} onClick={() => go(`/employees/${r.id}?tab=tasks`)} onKeyDown={(e) => { if (e.key === 'Enter') go(`/employees/${r.id}?tab=tasks`) }}>
              <td className="nx-tbl-rank num">{i + 1}</td>
              <td><span className="nx-tbl-who"><NxAvatar name={r.name} size={30} /><span><b>{r.name}</b><small>{[r.branch, r.job_title].filter(Boolean).join(' · ') || '—'}</small></span></span></td>
              <td><span className="nx-tbl-meter"><span className="num"><b>{r.tasks_done}</b></span><i><b style={{ width: `${(r.tasks_done / top) * 100}%` }} data-hue="mint" /></i></span></td>
              <td className="num">{r.tasks_open}</td>
              <td className="num">{r.present_days}</td>
              <td className="num" data-warn={r.late_days > 0 || undefined}>{r.late_days}</td>
              <td className="num">{r.avg_minutes ?? '—'}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {rows.length > 8 && <button type="button" className="nx-tbl-more" onClick={() => setAll(!all)}>{all ? 'عرض أقل' : `عرض الكل (${rows.length})`}</button>}
    </NxCard>
  )
}
