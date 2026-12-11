import { CalendarCheck2 } from 'lucide-react'
import { addDays, todayISO } from '../lib/dates'
import { useLoad } from '../lib/useLoad'
import { NxCard, type Hue } from '../ui/nx'

type Day = { date: string; state: 'present' | 'late' | 'absent' | 'leave' | 'off' | 'scheduled'; minutes: number }
type Overview = { calendar: Day[]; leave_counts: Record<string, number> }

const ITEMS: Array<[Day['state'], string, Hue]> = [['present', 'حضور في الموعد', 'mint'], ['late', 'حضور بتأخير', 'amber'], ['absent', 'غياب', 'rose'], ['leave', 'إجازة', 'sky']]

/** The person's last 30 days at a glance: attendance, lateness, absence and leave, and the hours worked. */
export function MyLast30({ userId }: { userId: number }) {
  const today = todayISO()
  const from = addDays(today, -29)
  const thisMonth = useLoad<Overview>(`/employees/${userId}/overview?month=${today.slice(0, 7)}`)
  const lastMonth = useLoad<Overview>(from.slice(0, 7) !== today.slice(0, 7) ? `/employees/${userId}/overview?month=${from.slice(0, 7)}` : null)
  const days = [...(lastMonth.data?.calendar ?? []), ...(thisMonth.data?.calendar ?? [])].filter((d) => d.date >= from && d.date <= today)
  const count = (s: Day['state']) => days.filter((d) => d.state === s).length
  const work = days.filter((d) => d.state !== 'off' && d.state !== 'scheduled').length
  const attended = count('present') + count('late')
  const hours = Math.round(days.reduce((n, d) => n + d.minutes, 0) / 60)
  const ready = !!thisMonth.data
  return (
    <NxCard title="آخر 30 يوماً" icon={<CalendarCheck2 size={17} />} className="my30">
      {!ready ? <div className="my30-skel" role="status" aria-label="جارٍ التحميل" /> : <>
        <div className="my30-top">
          <span><b className="num">{work ? Math.round((attended / work) * 100) : 0}%</b><small>نسبة الحضور</small></span>
          <span><b className="num">{attended}</b><small>من {work} يوم عمل</small></span>
          <span><b className="num">{hours}</b><small>ساعة عمل</small></span>
        </div>
        <div className="my30-bar" role="img" aria-label={ITEMS.map(([s, l]) => `${l} ${count(s)}`).join('، ')}>
          {ITEMS.map(([s, , hue]) => count(s) > 0 && <i key={s} data-hue={hue} style={{ flexGrow: count(s) }} />)}
        </div>
        <ul className="my30-legend">
          {ITEMS.map(([s, label, hue]) => <li key={s}><i data-hue={hue} />{label} <b className="num">{count(s)}</b></li>)}
        </ul>
      </>}
    </NxCard>
  )
}
