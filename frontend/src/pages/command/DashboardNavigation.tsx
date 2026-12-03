import { AlarmClock, ArrowUp, BadgeCheck, CalendarCheck, Clock3, ListTodo, TrendingUp, Trophy, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { HealthScore, type OperationsData } from './Operations'

const gazaClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Gaza', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h12',
})

export function DashboardClock({ now, updating, health }: { now: Date; updating: boolean; health?: OperationsData['health'] }) {
  const parts = gazaClock.formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(entry => entry.type === type)?.value
  const time = `${part('hour')}:${part('minute')}`
  const seconds = part('second')
  const period = part('dayPeriod') === 'AM' ? 'ص' : 'م'

  return <div className="nx-gm-header-status">
    <div className="nx-gm-clock">
      <span className="nx-gm-clock-label"><Clock3 size={15} aria-hidden="true" /> توقيت غزة</span>
      <time className="nx-gm-clock-time" dateTime={now.toISOString()} aria-label={`${time} ${period}`}>
        <span dir="ltr" className="num"><b>{time}</b><small aria-hidden="true">:{seconds}</small></span>
        <span className="nx-chip" data-hue="rose">{period}</span>
      </time>
      <span className="nx-gm-clock-update">{updating ? 'جارٍ تحديث اللوحة' : 'الساعة الآن'}</span>
    </div>
    {health && <HealthScore health={health} />}
  </div>
}

const sections = [
  ['gm-overview', 'النظرة العامة', ArrowUp],
  ['gm-generation', 'التوليد', Zap],
  ['gm-tasks', 'المهام', ListTodo],
  ['gm-exceptions', 'الاستثناءات', AlarmClock],
  ['gm-staff', 'الأداء', Trophy],
  ['gm-attendance', 'الحضور', CalendarCheck],
  ['gm-decisions', 'القرارات', BadgeCheck],
  ['gm-trends', 'الاتجاهات', TrendingUp],
] as const

export function DashboardNavigation() {
  const nav = useRef<HTMLElement>(null)
  const [selected, setSelected] = useState(() => window.location.hash.slice(1) || 'gm-overview')
  useEffect(() => {
    const select = () => setSelected(window.location.hash.slice(1) || 'gm-overview')
    window.addEventListener('hashchange', select)
    return () => window.removeEventListener('hashchange', select)
  }, [])
  useEffect(() => {
    const bar = nav.current
    if (!bar) return
    const container = bar.closest<HTMLElement>('.cc')
    if (!container) return
    const refresh = () => container.style.setProperty('--gm-nav-height', `${bar.offsetHeight}px`)
    const observer = new ResizeObserver(refresh)
    observer.observe(bar)
    refresh()
    return () => { observer.disconnect(); container.style.removeProperty('--gm-nav-height') }
  }, [])

  return <nav className="nx-gm-nav" ref={nav} aria-label="أقسام لوحة المدير العام">
    {sections.map(([id, title, Icon]) => <a className="nx-chip" href={`#${id}`} aria-current={selected === id ? 'location' : undefined} key={id}>
      <Icon size={15} aria-hidden="true" /> {title}
    </a>)}
  </nav>
}
