import { staffCount } from '../lib/format'
import { Building2, ChevronDown, ChevronsDownUp, ChevronsUpDown, Network, Search, UserRound, Users } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useUser } from '../app/auth'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { useLoad } from '../lib/useLoad'
import { ErrorBanner } from '../ui/Field'
import { NxAvatar, NxEmpty } from '../ui/nx'

type P = { id: number; name: string; job: string | null; avatar_url: string | null; status: string }
type Dept = { id: number | null; name: string; employees: P[] }
type Branch = { id: number; name: string; manager: P | null; departments: Dept[] }
type Chart = { name: string; people: P[]; branches: Branch[] }

const STATUS_NOTE: Record<string, string> = { trainee: 'متدرب', suspended: 'موقوف', terminated: 'منتهية خدمته' }

/** «الهيكل التنظيمي»: management, then branches, each branch's manager and departments, then the people. */
export function OrgChart() {
  useDocumentTitle('الهيكل التنظيمي')
  const me = useUser()
  const navigate = useNavigate()
  const { data, error, loading } = useLoad<Chart>('/org-chart')
  const [q, setQ] = useState('')
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const term = q.trim()
  const hit = (p: P) => !term || p.name.includes(term) || (p.job ?? '').includes(term)

  // With a search, only the branches, departments and people that match stay.
  const view = useMemo(() => {
    if (!data) return null
    const people = data.people.filter(hit)
    const branches = data.branches.map((b) => {
      const departments = b.departments.map((d) => ({ ...d, employees: d.employees.filter(hit) })).filter((d) => d.employees.length)
      const manager = b.manager && hit(b.manager) ? b.manager : null
      const own = !term || b.name.includes(term)
      return own ? { ...b, departments: term ? b.departments : departments } : { ...b, manager, departments }
    }).filter((b) => !term || b.name.includes(term) || b.manager && hit(b.manager) || b.departments.length)
    return { people, branches }
  }, [data, term]) // eslint-disable-line react-hooks/exhaustive-deps

  const keys = useMemo(() => (data?.branches ?? []).flatMap((b) => [`b${b.id}`, ...b.departments.map((d, i) => `b${b.id}d${d.id ?? i}`)]), [data])
  const isOpen = (k: string) => !!term || !closed.has(k)
  const toggle = (k: string) => setClosed((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n })
  const open = (p: P) => navigate(p.id === me.id ? '/me' : `/employees/${p.id}`)
  const total = (data?.branches ?? []).reduce((n, b) => n + b.departments.reduce((m, d) => m + d.employees.length, 0) + (b.manager ? 1 : 0), 0) + (data?.people.length ?? 0)

  return (
    <div className="nx og">
      <header className="mx-head">
        <div><h1>الهيكل التنظيمي</h1><p>{data ? <>{data.branches.length} فروع · <span className="num">{staffCount(total)}</span>. اضغط على موظف لفتح ملفه.</> : 'الإدارة، فالفروع، فمدير الفرع، فالأقسام، فالموظفون.'}</p></div>
        <div className="mx-tools">
          <button type="button" className="mx-problems" onClick={() => setClosed(new Set())}><ChevronsUpDown size={15} aria-hidden="true" /> توسيع الكل</button>
          <button type="button" className="mx-problems" onClick={() => setClosed(new Set(keys))}><ChevronsDownUp size={15} aria-hidden="true" /> طيّ الكل</button>
        </div>
      </header>
      <label className="pm-search og-search"><Search size={16} aria-hidden="true" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث عن موظف أو وظيفة أو فرع" aria-label="بحث في الهيكل" /></label>
      <ErrorBanner text={error} />
      {loading && !data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" style={{ blockSize: 320 }} />
        : !view || (view.people.length === 0 && view.branches.length === 0) ? <NxEmpty icon={<Network size={22} />} title="لا نتائج تطابق البحث" />
        : <div className="og-tree">
          <section className="og-root">
            <div className="og-node og-company"><Building2 size={18} aria-hidden="true" /><b>{data!.name}</b></div>
            {view.people.length > 0 && <ul className="og-people">{view.people.map((p) => <Person key={p.id} p={p} onOpen={open} />)}</ul>}
          </section>
          <ul className="og-branches">
            {view.branches.map((b) => {
              const bk = `b${b.id}`
              const count = b.departments.reduce((n, d) => n + d.employees.length, 0) + (b.manager ? 1 : 0)
              return <li key={b.id} className="og-branch">
                <button type="button" className="og-node og-bhead" aria-expanded={isOpen(bk)} onClick={() => toggle(bk)}>
                  <Building2 size={17} aria-hidden="true" /><b>{b.name}</b><small className="num">{count}</small><ChevronDown size={16} aria-hidden="true" />
                </button>
                {isOpen(bk) && <div className="og-bbody">
                  {b.manager && <div className="og-mgr"><small>مدير الفرع</small><Person p={b.manager} onOpen={open} /></div>}
                  {b.departments.length === 0 && !b.manager && <p className="eh-muted">لا موظفين في هذا الفرع.</p>}
                  {b.departments.map((d, i) => {
                    const dk = `${bk}d${d.id ?? i}`
                    return <div key={dk} className="og-dept">
                      <button type="button" className="og-dhead" aria-expanded={isOpen(dk)} onClick={() => toggle(dk)}>
                        <Users size={15} aria-hidden="true" />{d.name}<small className="num">{d.employees.length}</small><ChevronDown size={14} aria-hidden="true" />
                      </button>
                      {isOpen(dk) && <ul className="og-people">{d.employees.map((p) => <Person key={p.id} p={p} onOpen={open} />)}</ul>}
                    </div>
                  })}
                </div>}
              </li>
            })}
          </ul>
        </div>}
    </div>
  )
}

function Person({ p, onOpen }: { p: P; onOpen(p: P): void }): ReactNode {
  return <li><button type="button" className="og-person" data-off={p.status === 'suspended' || p.status === 'terminated' || undefined} onClick={() => onOpen(p)}>
    {p.avatar_url ? <img src={p.avatar_url} alt="" width={34} height={34} /> : <NxAvatar name={p.name} size={34} />}
    <span><b>{p.name}</b><small>{[p.job, STATUS_NOTE[p.status]].filter(Boolean).join(' · ') || <UserRound size={12} aria-hidden="true" />}</small></span>
  </button></li>
}
