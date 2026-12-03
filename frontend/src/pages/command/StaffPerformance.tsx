import { Trophy, Users, Wrench } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { useLoad } from '../../lib/useLoad'
import { NxAvatar, NxCard, NxEmpty } from '../../ui/nx'

interface Row {
  id: number; name: string; branch: string | null; job_title: string | null; technician: boolean
  tasks_done: number; tasks_open: number; tasks_cancelled: number; avg_minutes: number | null; present_days: number; late_days: number
}
interface Data {
  days: number
  technicians: { count: number; tasks_done: number; tasks_open: number; present_days: number; late_days: number }
  employees: { count: number; tasks_done: number; tasks_open: number; present_days: number; late_days: number }
  people: Row[]
}

/** How technicians and employees performed lately; every row opens the person's file. */
export function StaffPerformance() {
  const [days, setDays] = useState(30)
  const [who, setWho] = useState<'tech' | 'staff'>('tech')
  const { data, error } = useLoad<Data>(`/command/staff-performance?days=${days}`)
  const go = useNavigate()
  const tech = who === 'tech'
  const rows = (data?.people ?? []).filter((r) => r.technician === tech).slice(0, 12)
  const top = Math.max(1, ...rows.map((r) => r.tasks_done))
  const sum = tech ? data?.technicians : data?.employees

  return (
    <NxCard id="gm-staff" title="أداء الموظفين والفنيين" icon={<Trophy size={18} />} action={
      <div className="cc-seg sm" role="radiogroup" aria-label="المدة">
        {[7, 30, 90].map((d) => <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => setDays(d)}><span className="num">{d}</span> يوماً</button>)}
      </div>}>
      <div className="cc-seg" role="radiogroup" aria-label="الفئة">
        <button type="button" role="radio" aria-checked={tech} onClick={() => setWho('tech')}><Wrench size={15} /> الفنيون</button>
        <button type="button" role="radio" aria-checked={!tech} onClick={() => setWho('staff')}><Users size={15} /> الموظفون</button>
      </div>
      {error && <p className="banner danger">{error}</p>}
      {sum && <div className="sp-sum">
        <span><b className="num">{sum.count}</b><small>نشِط</small></span>
        <span><b className="num">{sum.tasks_done}</b><small>مهمة منجزة</small></span>
        <span><b className="num">{sum.tasks_open}</b><small>مفتوحة</small></span>
        <span><b className="num">{sum.present_days}</b><small>يوم حضور</small></span>
        <span><b className="num">{sum.late_days}</b><small>يوم تأخير</small></span>
      </div>}
      {data && rows.length === 0 ? <NxEmpty icon={<Users size={24} />} title="لا نشاط في هذه المدة" /> : (
        <ul className="sp-list">{rows.map((r, i) => (
          <li key={r.id}><button type="button" onClick={() => go(`/employees/${r.id}?tab=tasks`)} aria-label={`فتح ملف ${r.name}`}>
            <span className="sp-rank num">{i + 1}</span>
            <NxAvatar name={r.name} size={34} />
            <span className="sp-who"><b>{r.name}</b><small>{[r.branch, r.job_title].filter(Boolean).join(' · ')}</small>
              <span className="sp-bar"><i style={{ width: `${(r.tasks_done / top) * 100}%` }} /></span></span>
            <span className="sp-nums"><b className="num">{r.tasks_done}</b><small>منجزة</small></span>
            <span className="sp-nums"><b className="num">{r.present_days}</b><small>حضور{r.late_days ? ` · ${r.late_days} تأخير` : ''}</small></span>
            {r.avg_minutes !== null && <span className="sp-nums"><b className="num">{r.avg_minutes}</b><small>دقيقة/مهمة</small></span>}
          </button></li>
        ))}</ul>
      )}
    </NxCard>
  )
}
