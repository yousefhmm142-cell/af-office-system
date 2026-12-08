import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { useUser } from './auth'
import { navFor } from './nav'
import { t } from '../lib/i18n'

type Tab = { path: string; title: string }
const KEY = 'af-open-tabs'
const MAX = 8
const SUFFIX = ' · أبناء فارس أبو زايد'

function load(): Tab[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((tab): tab is Tab => typeof tab?.path === 'string' && typeof tab?.title === 'string').slice(0, MAX) : []
  } catch { return [] }
}
function save(tabs: Tab[]) {
  try { localStorage.setItem(KEY, JSON.stringify(tabs)) } catch { /* not kept, still shown */ }
}

/** The pages opened in this browser, as tabs under the top bar: up to eight, kept between visits. */
export function OpenTabs() {
  const user = useUser()
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const [tabs, setTabs] = useState<Tab[]>(load)
  const path = pathname + search

  useEffect(() => {
    // The page names itself a moment after it opens; until then, the menu's name for its section.
    const items = navFor(user)
    const section = items.filter((item) => item.to === '/' ? pathname === '/' : pathname === item.to || pathname.startsWith(`${item.to}/`))
      .sort((a, b) => b.to.length - a.to.length)[0]
    const name = () => {
      const own = document.title.endsWith(SUFFIX) ? document.title.slice(0, -SUFFIX.length) : ''
      // A section's own page keeps the menu's name (the home page titles itself with a greeting).
      if (section && section.to === pathname) return section.label
      return own || (section ? section.label : t('صفحة'))
    }
    const put = (title: string) => setTabs((list) => {
      const at = list.findIndex((tab) => tab.path === path)
      const next = at >= 0 ? list.map((tab, i) => i === at ? { path, title } : tab) : [...list, { path, title }].slice(-MAX)
      save(next)
      return next
    })
    put(name())
    const timer = window.setTimeout(() => put(name()), 400)
    return () => window.clearTimeout(timer)
  }, [path, pathname, user])

  function close(tab: Tab) {
    const at = tabs.findIndex((item) => item.path === tab.path)
    const next = tabs.filter((item) => item.path !== tab.path)
    setTabs(next)
    save(next)
    if (tab.path === path) navigate(next[Math.min(at, next.length - 1)]?.path ?? '/')
  }

  if (tabs.length < 2) return null
  return (
    <nav className="open-tabs" aria-label={t('الصفحات المفتوحة')}>
      {tabs.map((tab) => (
        <span key={tab.path} className="open-tab" aria-current={tab.path === path ? 'page' : undefined}>
          <Link to={tab.path} title={tab.title}>{tab.title}</Link>
          <button type="button" onClick={() => close(tab)} aria-label={`${t('إغلاق')} ${tab.title}`}><X size={13} aria-hidden="true" /></button>
        </span>
      ))}
    </nav>
  )
}
