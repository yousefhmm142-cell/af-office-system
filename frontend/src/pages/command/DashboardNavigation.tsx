import { dtf } from '../../lib/intl'
import { AlarmClock, ArrowUp, BadgeCheck, CalendarCheck, Clock3, ListTodo, TrendingUp, Trophy, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { HealthScore, type OperationsData } from './Operations'

const gazaClock = dtf('en-US', {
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
  ['gm-attendance', 'الحضور', CalendarCheck],
  ['gm-tasks', 'المهام', ListTodo],
  ['gm-exceptions', 'الاستثناءات', AlarmClock],
  ['gm-staff', 'الأداء', Trophy],
  ['gm-decisions', 'القرارات', BadgeCheck],
  ['gm-trends', 'الاتجاهات', TrendingUp],
] as const

/** A light bar of the board's sections: it stays under the top bar and follows the section being read. */
export function DashboardNavigation() {
  const nav = useRef<HTMLElement>(null)
  const [selected, setSelected] = useState(() => window.location.hash.slice(1) || 'gm-overview')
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
  useEffect(() => {
    // The current section is the last one whose top has passed just under the bar.
    let frame = 0
    const follow = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const line = (nav.current?.getBoundingClientRect().bottom ?? 0) + 24
        let current: string = sections[0][0]
        for (const [id] of sections) {
          const top = document.getElementById(id)?.getBoundingClientRect().top
          if (top !== undefined && top <= line) current = id
        }
        // At the very bottom, the last sections can never reach the line: take the last one.
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = 'gm-trends'
        setSelected(current)
      })
    }
    follow()
    window.addEventListener('scroll', follow, { passive: true })
    window.addEventListener('resize', follow)
    return () => { cancelAnimationFrame(frame); window.removeEventListener('scroll', follow); window.removeEventListener('resize', follow) }
  }, [])
  useEffect(() => {
    // Keep the highlighted button in view when the bar scrolls sideways on a phone.
    nav.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected])

  return <nav className="nx-gm-nav" ref={nav} aria-label="أقسام لوحة المدير العام">
    {sections.map(([id, title, Icon]) => <a href={`#${id}`} aria-current={selected === id ? 'location' : undefined} key={id}>
      <Icon size={14} aria-hidden="true" /> {title}
    </a>)}
  </nav>
}
