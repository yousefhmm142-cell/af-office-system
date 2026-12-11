import { Fingerprint, ListChecks } from 'lucide-react'
import { clock12 } from '../../lib/format'
import { useLoad } from '../../lib/useLoad'
import { NxCard, NxEmpty } from '../../ui/nx'
import { ScrollTable } from '../../ui/ScrollTable'
import type { Mine } from '../attendance/lib'
import type { MeHome } from './EmployeeHome'
import { dayStatus, longDay, minutes, PUNCH_SOURCE, when } from './lib'

export type MineDetail = Mine & {
  recent_punches?: Array<{ at: string; kind: 'in' | 'out'; source: string; point: string | null }>
  summary?: Array<{ date: string; status: string; schedule: string | null; in: string | null; out: string | null; worked_min: number; required_min: number; late_min: number; early_min: number; overtime_min: number; note: string | null }>
}

/** My attendance in detail: the grace period, the last ten punches, and a line for every day of the month. */
export function MyDaysDetail({ data }: { data: MineDetail }) {
  const home = useLoad<MeHome>('/me/home')
  const grace = home.data?.schedule?.grace_minutes
  const days = (data.summary ?? []).filter((d) => d.status !== 'future')
  return (
    <div className="nx md">
      {data.schedule && <p className="md-grace">
        دوامك <b>{data.schedule.name}</b> من <b className="num">{clock12(data.schedule.start_time)}</b> إلى <b className="num">{clock12(data.schedule.end_time)}</b>
        {grace != null && <> · مهلة السماح <b className="num">{grace}</b> دقيقة: من يحضر خلالها لا يُحسب متأخراً.</>}
      </p>}
      <div className="md-grid">
        <NxCard title="آخر حركاتي" icon={<Fingerprint size={17} />}>
          {!data.recent_punches?.length ? <NxEmpty icon={<Fingerprint size={20} />} title="لا توجد حركات بعد" /> : <ul className="md-punches">
            {data.recent_punches.map((p, i) => <li key={i}>
              <span className="nx-chip nx-chip-dot" data-hue={p.kind === 'in' ? 'mint' : 'violet'}>{p.kind === 'in' ? 'حضور' : 'انصراف'}</span>
              <b className="num">{when(p.at)}</b>
              <small>{PUNCH_SOURCE[p.source] ?? p.source}{p.point ? ` · ${p.point}` : ''}</small>
            </li>)}
          </ul>}
        </NxCard>
        <NxCard title="ملخص الأيام" icon={<ListChecks size={17} />} className="md-days">
          {days.length === 0 ? <NxEmpty icon={<ListChecks size={20} />} title="لا توجد أيام في هذا الشهر بعد" /> : <ScrollTable label="ملخص أيام الشهر">
            <table className="tbl md-tbl">
              <thead><tr><th scope="col">اليوم</th><th scope="col">الحالة</th><th scope="col">الحضور</th><th scope="col">الانصراف</th><th scope="col">الفعلي / المطلوب</th><th scope="col">التأخير</th><th scope="col">انصراف مبكر</th><th scope="col">إضافي</th></tr></thead>
              <tbody>{[...days].reverse().map((d) => {
                const s = dayStatus(d.status)
                return <tr key={d.date}>
                  <th scope="row">{longDay(d.date)}{d.note && <small className="af-sub">{d.note}</small>}</th>
                  <td><span className="nx-chip nx-chip-dot" data-hue={s.hue}>{s.label}</span></td>
                  <td className="num">{clock12(d.in) || '—'}</td>
                  <td className="num">{clock12(d.out) || '—'}</td>
                  <td className="num">{d.required_min ? `${minutes(d.worked_min)} / ${minutes(d.required_min)}` : minutes(d.worked_min)}</td>
                  <td className="num" data-warn={d.late_min > 0 || undefined}>{d.late_min ? minutes(d.late_min) : '—'}</td>
                  <td className="num" data-warn={d.early_min > 0 || undefined}>{d.early_min ? minutes(d.early_min) : '—'}</td>
                  <td className="num" data-ok={d.overtime_min > 0 || undefined}>{d.overtime_min ? minutes(d.overtime_min) : '—'}</td>
                </tr>
              })}</tbody>
            </table>
          </ScrollTable>}
        </NxCard>
      </div>
    </div>
  )
}
