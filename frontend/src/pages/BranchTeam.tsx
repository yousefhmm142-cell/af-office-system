import { CalendarCheck2, ClipboardList, Network, ShieldCheck, UserRound, UsersRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api, ApiError } from '../api/client'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { useLoad } from '../lib/useLoad'
import { ErrorBanner } from '../ui/Field'
import { Loading } from '../ui/PageHead'
import { Avatar } from '../ui/primitives'
import { useToast } from '../ui/Toast'

interface Person {
  id: number; name: string; username: string; role: { key: string | null; name: string | null }; job_title: string | null
  department: { id: number; name: string } | null; status: string; today: 'none' | 'in' | 'late' | 'out'
  tasks: { done: number; open: number }; pages: string[]; locked: Array<{ key: string; enabled: boolean }>; is_employee: boolean
}
interface TeamData {
  branch: { id: number; name: string }
  summary: { total: number; present: number; tasks_open: number; tasks_done: number }
  pages: Array<{ key: string; label: string }>
  people: Person[]
}
type Tab = 'staff' | 'access' | 'structure'
const TODAY: Record<Person['today'], string> = { none: 'لم يحضر بعد', in: 'حاضر', late: 'حاضر متأخراً', out: 'انصرف' }

/** The branch manager's team page: who works in the branch, what each may open, and how it is organised. */
export function BranchTeam() {
  useDocumentTitle('فريق الفرع')
  const { data, error, loading, setData } = useLoad<TeamData>('/branch/team')
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'access' ? 'access' : params.get('tab') === 'structure' ? 'structure' : 'staff'
  const tabs: Array<[Tab, string]> = [['staff', 'الموظفون'], ['access', 'الصلاحيات'], ['structure', 'هيكلة الفرع']]

  return (
    <div className="settings af-branch-settings">
      <header className="ph">
        <div><h1>فريق الفرع</h1><p className="muted">{data ? `موظفو فرع ${data.branch.name}، والصفحات المفتوحة لكل منهم، وهيكلة الفرع.` : 'موظفو فرعك وصلاحياتهم وهيكلتهم.'}</p></div>
      </header>
      <ErrorBanner text={error} />
      {loading && !data && <Loading />}
      {data && <>
        <div className="bt-stats">
          <div className="card"><UsersRound size={18} /><b className="num">{data.summary.total}</b><small>موظفاً في الفرع</small></div>
          <div className="card"><CalendarCheck2 size={18} /><b className="num">{data.summary.present}</b><small>حاضر اليوم</small></div>
          <div className="card"><ClipboardList size={18} /><b className="num">{data.summary.tasks_open}</b><small>مهمة مفتوحة</small></div>
          <div className="card"><ClipboardList size={18} /><b className="num">{data.summary.tasks_done}</b><small>مهمة منجزة</small></div>
        </div>
        <div className="segmented" role="radiogroup" aria-label="أقسام الصفحة">
          {tabs.map(([key, label]) => <button key={key} type="button" role="radio" aria-checked={tab === key} onClick={() => setParams(key === 'staff' ? {} : { tab: key }, { replace: true })}>{label}</button>)}
        </div>
        {tab === 'staff' && <Staff data={data} />}
        {tab === 'access' && <Access data={data} setData={setData} />}
        {tab === 'structure' && <Structure data={data} />}
      </>}
    </div>
  )
}

function Who({ p }: { p: Person }) {
  return <span className="perm-who"><Avatar name={p.name} size={40} /><span><b>{p.name}</b><small className="af-sub">{[p.job_title, p.role.name].filter(Boolean).join(' · ')}</small></span></span>
}

function Staff({ data }: { data: TeamData }) {
  const [q, setQ] = useState('')
  const list = data.people.filter((p) => !q.trim() || p.name.includes(q.trim()) || p.username.includes(q.trim()))
  return <>
    <input className="input" type="search" placeholder="ابحث باسم الموظف" aria-label="بحث" value={q} onChange={(e) => setQ(e.target.value)} />
    {!list.length && <p className="card af-pad">لا يوجد موظف بهذا الاسم.</p>}
    <ul className="perm-cards">{list.map((p) => (
      <li className="perm-card card" key={p.id}>
        <Who p={p} />
        <div className="bt-meta">
          <span className="pill" data-today={p.today}>{TODAY[p.today]}</span>
          {p.department && <span className="pill">{p.department.name}</span>}
          <span className="pill">مهام: <b className="num">{p.tasks.done}</b> منجزة · <b className="num">{p.tasks.open}</b> مفتوحة</span>
        </div>
        <Link className="btn" to={`/employees/${p.id}`}><UserRound size={16} /> الملف</Link>
      </li>
    ))}</ul>
  </>
}

function Access({ data, setData }: { data: TeamData; setData: (u: (d: TeamData | null) => TeamData | null) => void }) {
  const toast = useToast()
  const [saving, setSaving] = useState<number | null>(null)
  const people = data.people.filter((p) => p.is_employee)

  async function toggle(id: number, key: string, enabled: boolean) {
    setSaving(id)
    try {
      await api(`/settings/branch/users/${id}/page`, { method: 'PUT', body: { key, enabled } })
      setData((cur) => cur && { ...cur, people: cur.people.map((p) => p.id !== id ? p : { ...p, pages: enabled ? [...p.pages, key] : p.pages.filter((x) => x !== key) }) })
      toast(enabled ? 'فُتحت الصفحة للاطلاع' : 'أُغلقت الصفحة')
    } catch (e) { toast(e instanceof ApiError ? e.message : 'تعذّر حفظ الصلاحية.', 'danger') }
    finally { setSaving(null) }
  }
  if (!data.pages.length) return <p className="card af-pad">لا توجد صفحات متاحة للتفويض.</p>
  return <>
    <section className="card"><div className="card-h"><span className="ico-round brand"><ShieldCheck size={16} /></span><h2>الصفحات المفتوحة لكل موظف</h2></div>
      <p className="card-empty">اضغط على اسم الصفحة لفتحها للاطلاع أو لإغلاقها، ويُحفظ التغيير فوراً. تظهر هنا حسابات الموظفين فقط.</p></section>
    <ul className="perm-cards">{people.map((p) => <li className="perm-card card" key={p.id}>
      <Who p={p} />
      <div className="perm-pages" role="group" aria-label={`الصفحات المفتوحة لـ${p.name}`}>
        {data.pages.map((page) => {
          const locked = p.locked.find((o) => o.key === page.key)
          const on = locked?.enabled ?? p.pages.includes(page.key)
          return <button key={page.key} type="button" className="perm-chip" aria-pressed={on} disabled={saving !== null || !!locked}
            title={locked ? 'محددة من إعدادات الشركة' : undefined} onClick={() => void toggle(p.id, page.key, !on)}>{page.label}{locked && ' · من الإدارة'}</button>
        })}
      </div>
    </li>)}</ul>
  </>
}

function Structure({ data }: { data: TeamData }) {
  const manager = data.people.find((p) => p.role.key === 'branch_manager')
  const groups = useMemo(() => {
    const map = new Map<string, Person[]>()
    for (const p of data.people) {
      if (p === manager) continue
      const k = p.department?.name ?? 'بدون قسم'
      map.set(k, [...(map.get(k) ?? []), p])
    }
    return [...map.entries()]
  }, [data, manager])
  return (
    <section className="card bt-tree" aria-label="هيكلة الفرع">
      <div className="card-h"><span className="ico-round brand"><Network size={16} /></span><h2>هيكلة فرع {data.branch.name}</h2></div>
      {manager && <div className="bt-root"><Link to={`/employees/${manager.id}`}><Avatar name={manager.name} size={44} /><span><b>{manager.name}</b><small>مدير الفرع</small></span></Link></div>}
      <div className="bt-branches">{groups.map(([name, members]) => (
        <div className="bt-dept" key={name}>
          <h3>{name} <small className="num">{members.length}</small></h3>
          <ul>{members.map((p) => <li key={p.id}><Link to={`/employees/${p.id}`}><Avatar name={p.name} size={30} /><span><b>{p.name}</b><small>{p.job_title ?? p.role.name}</small></span></Link></li>)}</ul>
        </div>
      ))}</div>
    </section>
  )
}
