import { dtf } from '../../lib/intl'
import { useEffect, useState } from 'react'
import { formatLongDate, formatWeekday } from '../../lib/format'

const gaza = dtf('en-US', { timeZone: 'Asia/Gaza', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h12' })

/** The time every second, in its own small component, so the board around it is not drawn again each second. */
function useSecond() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    let timer = 0
    // Tick on the second boundary, so the seconds never skip.
    const tick = () => { setNow(new Date()); timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5) }
    timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5)
    return () => window.clearTimeout(timer)
  }, [])
  return now
}

function parts(now: Date) {
  const list = gaza.formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) => list.find((entry) => entry.type === type)?.value ?? ''
  return { time: `${part('hour')}:${part('minute')}`, seconds: part('second'), period: part('dayPeriod') === 'AM' ? 'ص' : 'م' }
}

/** HR's clock beside the greeting: time with seconds, and how long ago the board was refreshed. */
export function BoardClock({ stamp, updating }: { stamp: number; updating: boolean }) {
  const now = useSecond()
  const { time, seconds, period } = parts(now)
  const ago = Math.max(0, Math.round((now.getTime() - stamp) / 1000))
  return (
    <div className="cc-clock" aria-label="الساعة الآن">
      <b className="num"><span dir="ltr">{time}<small>:{seconds}</small></span><em>{period === 'ص' ? 'صباحاً' : 'مساءً'}</em></b>
      <span>{updating ? 'جارٍ التحديث…' : `حُدّث قبل ${ago < 60 ? `${ago} ث` : `${Math.round(ago / 60)} د`}`}</span>
    </div>
  )
}

/** The office screen's large clock: 12-hour time with ص/م, the date, and «بتوقيت غزة». */
export function TvClock() {
  const now = useSecond()
  const { time, seconds, period } = parts(now)
  return (
    <div className="tv-clock" role="timer" aria-label={`${time} ${period === 'ص' ? 'صباحاً' : 'مساءً'} بتوقيت غزة`}>
      <span className="tv-clock-time num" dir="ltr"><b>{time}</b><small>:{seconds}</small></span>
      <span className="tv-clock-side">
        <em>{period === 'ص' ? 'صباحاً' : 'مساءً'}</em>
        <span>{formatWeekday(now)} {formatLongDate(now)}</span>
        <small>بتوقيت غزة</small>
      </span>
    </div>
  )
}
