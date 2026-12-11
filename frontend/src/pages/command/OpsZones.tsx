import { CalendarDays, MapPin } from 'lucide-react'
import { useEffect, useState } from 'react'
import { describeDay } from '../../lib/dates'
import { useLoad } from '../../lib/useLoad'
import { ErrorBanner } from '../../ui/Field'
import { Loading } from '../../ui/PageHead'
import { defaultAlertSettings } from '../generation/model'
import type { DistributionData } from '../distribution/DistributionPage'
import { SheetView } from '../distribution/SheetView'
import { clock12 } from '../../lib/format'

export type ZoneLine = { zone: string; supplied: boolean; hours: number | null; runs: Array<{ on: string; off: string }> }

const t12 = (hm: string) => (hm ? clock12(hm) : '—')

/** A branch's distribution zones on one day: when each zone was connected (وصل) and cut (فصل), as on the branch's own sheet. */
export function OpsZones({ branchId, days, onLoaded }: { branchId: number; days: string[]; onLoaded?(date: string, zones: ZoneLine[]): void }) {
  const [date, setDate] = useState(days[days.length - 1] ?? '')
  const load = useLoad<DistributionData>(date ? `/distribution/${date}?branch_id=${branchId}` : null)
  const data = load.data
  const sheet = data?.sheet ?? null
  const zoneNames = new Map(data?.zones.map((z) => [z.id, z.name]))
  const lines: ZoneLine[] = sheet ? sheet.zones.map((z) => ({
    zone: zoneNames.get(z.zoneId) ?? 'منطقة', supplied: z.supplied, hours: z.supplyHours,
    runs: z.runs.filter((r) => r.start || r.end).map((r) => ({ on: r.start, off: r.end })),
  })) : []
  const key = sheet ? `${date}:${lines.length}` : ''
  useEffect(() => { if (key && onLoaded) onLoaded(date, lines) }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  return <article className="hc-card op-card op-zones">
    <div className="hc-h"><div className="hc-titles"><h2><MapPin size={18} /> مناطق التوزيع: الوصل والفصل</h2>
      <small>لكل منطقة أوقات وصل الكهرباء وفصلها في اليوم المختار، كما في كشف الفرع</small></div></div>
    {days.length === 0 ? <p className="card-empty">لا كشوف توزيع في هذه المدة.</p> : <>
      <div className="op-days" role="group" aria-label="اليوم">
        <CalendarDays size={16} aria-hidden="true" />
        {[...days].reverse().slice(0, 14).map((d) => <button key={d} type="button" aria-pressed={d === date} onClick={() => setDate(d)}>
          {describeDay(d).weekday} <span className="num">{Number(d.slice(8))}/{Number(d.slice(5, 7))}</span></button>)}
      </div>
      <ErrorBanner text={load.error} />
      {load.loading && !data ? <Loading /> : !sheet ? <p className="card-empty">لا كشف توزيع لهذا اليوم.</p> : <>
        <div className="nx-tbl-wrap"><table className="nx-tbl op-zone-tbl">
          <thead><tr><th scope="col">المنطقة</th><th scope="col">ساعات التغذية</th><th scope="col">الوصل والفصل</th></tr></thead>
          <tbody>{lines.map((z, i) => <tr key={i}>
            <td><b>{z.zone}</b></td>
            <td className="num">{z.supplied ? (z.hours ?? '—') : <span className="nx-chip" data-hue="rose">بدون تغذية</span>}</td>
            <td><span className="op-runs">{z.runs.length === 0 ? '—' : z.runs.map((r, k) => <span key={k} className="op-run">
              <span data-k="on">وصل <b className="num">{t12(r.on)}</b></span><span data-k="off">فصل <b className="num">{t12(r.off)}</b></span>
            </span>)}</span></td>
          </tr>)}</tbody>
        </table></div>
        <SheetView sheet={sheet} ctx={{ zoneNames, names: new Map(), settings: defaultAlertSettings }} />
      </>}
    </>}
  </article>
}
