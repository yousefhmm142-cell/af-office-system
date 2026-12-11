import { ChoiceField } from '../ui/ChoiceField'
import { KeyRound, Save, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, ApiError } from '../api/client'
import { SCOPE_LABEL, type Override, type PermissionDef, type RoleGrants, type Scope, type User } from '../api/types'
import { useUser } from '../app/auth'
import { useLoad } from '../lib/useLoad'
import { ErrorBanner } from '../ui/Field'
import { Loading, PageHead } from '../ui/PageHead'
import { Button } from '../ui/primitives'
import { ScrollTable } from '../ui/ScrollTable'
import { useToast } from '../ui/Toast'
import { useConfirm } from '../ui/Confirm'

interface Matrix { permissions: PermissionDef[]; roles: RoleGrants[]; scopes: Scope[] }

const groupsOf = (perms: PermissionDef[]) => {
  const out = new Map<string, PermissionDef[]>()
  perms.forEach((p) => out.set(p.group, [...(out.get(p.group) ?? []), p]))
  return [...out.entries()]
}

function PermissionToggle({name,on,disabled,toggle}:{name:string;on:boolean;disabled:boolean;toggle():void}) {
  return <button type="button" className="perm-switch" role="switch" aria-checked={on} aria-label={name} data-on={on || undefined} disabled={disabled} onClick={toggle}><i aria-hidden="true"/><span>{on ? 'مفعّلة' : 'موقوفة'}</span></button>
}

function SaveBar({count,busy,reset,save}:{count:number;busy:boolean;reset():void;save():void}) {
  return <div className="af-permission-save">
    <strong role="status">{count ? `تغييرات غير محفوظة · ${count}` : 'جميع التغييرات محفوظة'}</strong>
    <Button disabled={!count || busy} onClick={reset}>تراجع</Button>
    <Button variant="primary" icon={<Save size={18}/>} disabled={!count || busy} busy={busy} onClick={save}>حفظ التغييرات</Button>
  </div>
}

/** One plain sentence for each permission: what the person can do with it. */
export const EXPLAIN: Record<string, string> = {
  'branches.view': 'يرى قائمة الفروع وبيانات كل فرع.',
  'branches.manage': 'يضيف فرعاً جديداً، ويعدّل بيانات الفروع وأقسامها.',
  'schedules.view': 'يرى الدوامات وأوقاتها.',
  'schedules.manage': 'ينشئ الدوامات ويعدّل أوقاتها وأيامها.',
  'holidays.manage': 'يضيف العطل الرسمية فلا تُحسب غياباً.',
  'departments.manage': 'ينشئ أقسام الموظفين مثل المحصّلين والفنيين.',
  'users.view': 'يرى قائمة المستخدمين وأدوارهم.',
  'employees.view': 'يفتح ملفات الموظفين، ويرى الراتب فيها.',
  'employees.manage': 'يعدّل ملف الموظف وحالته (فعّال، موقوف، مفصول).',
  'users.manage': 'يضيف مستخدمين، ويعدّل بياناتهم، ويغيّر رموز دخولهم.',
  'attendance.view': 'يرى حضور الموظفين وانصرافهم وتأخيرهم.',
  'attendance.manage': 'يعتمد أيام الحضور، ويعدّلها، ويسجّلها يدوياً.',
  'attendance.points': 'يطبع أوراق الـQR ويضبط شبكة المكتب لتسجيل الحضور.',
  'generation.view': 'يرى تقارير التوليد اليومية.',
  'generation.fill': 'يعبّئ تقرير التوليد، ويضبط مولدات الفرع ووقوده.',
  'generation.approve': 'يعتمد تقارير التوليد أو يعيد فتحها للتعديل.',
  'distribution.view': 'يرى كشوف التوزيع اليومية.',
  'distribution.fill': 'يعبّئ كشف التوزيع، ويضبط مناطق التوزيع.',
  'distribution.approve': 'يعتمد كشوف التوزيع أو يعيد فتحها للتعديل.',
  'seals.view': 'يرى سجل الأختام وما صُرف منها.',
  'seals.manage': 'يصرف الأختام ويسجّل استخدامها.',
  'tasks.view': 'يرى المهام الميدانية وحالتها.',
  'tasks.manage': 'ينشئ المهام ويرسلها للفنيين، ويضبط أنواعها ومناطقها.',
  'payroll.view': 'يرى دفعات الرواتب ومبالغها.',
  'payroll.manage': 'يجهّز الرواتب والخصومات والسلف والدفعات.',
  'payroll.approve': 'يعتمد دفعة الرواتب فتصبح جاهزة للصرف.',
  'payroll.deductions': 'يقرّر الخصومات، ويختار أقساط السلف في كل دفعة.',
  'leaves.decide': 'يوافق على طلبات الإجازة أو يرفضها، ويحدد أرصدتها.',
  'leaves.final': 'يقرّر في طلبات الإجازة المرفوعة إلى الإدارة.',
  'messages.groups': 'يرسل رسالة واحدة إلى فرع أو قسم أو إلى الجميع.',
  'permissions.branch_manage': 'يفتح صفحات إضافية لموظفي فرعه.',
  'permissions.manage': 'يغيّر صلاحيات الأدوار والأشخاص، ومنها هذه الصفحة.',
  'audit.view': 'يرى سجل كل ما عُمل في النظام ومن عمله.',
}
/** Permissions that change who controls money or access: asked twice before they are given. */
const SENSITIVE = new Set(['permissions.manage', 'payroll.approve'])
const SCOPES: Array<[Scope, string]> = [['own', 'نفسه'], ['branch', 'فرعه'], ['all', 'الكل']]
const matches = (q: string, p: PermissionDef) => !q || [p.name, p.group, p.key, EXPLAIN[p.key] ?? ''].some((text) => text.includes(q))

export function Permissions({ embedded = false }: { embedded?: boolean } = {}) {
  const [tab, setTab] = useState<'roles' | 'people'>('roles')
  const [blocked,setBlocked]=useState(false)
  return (
    <>
      {!embedded && <PageHead title="الصلاحيات" eyebrow="من يرى ماذا، ومن يعدّل ماذا، وفي أي فروع" />}
      <div className="segmented af-tabs" role="radiogroup" aria-label="نوع الصلاحيات">
        <button type="button" role="radio" disabled={blocked} aria-checked={tab === 'roles'} onClick={() => setTab('roles')}>صلاحيات الأدوار</button>
        <button type="button" role="radio" disabled={blocked} aria-checked={tab === 'people'} onClick={() => setTab('people')}>استثناءات لشخص</button>
      </div>
      {tab === 'roles' ? <RolesMatrix blocked={blocked} setBlocked={setBlocked}/> : <PersonOverrides onBlocked={setBlocked}/>}
    </>
  )
}

function RolesMatrix({blocked,setBlocked}:{blocked:boolean;setBlocked(v:boolean):void}) {
  const { data, error, loading, setData } = useLoad<Matrix>('/permissions')
  const [roleId, setRoleId] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => { setBlocked(false) }, [setBlocked])
  if (loading && !data) return <Loading />
  if (!data) return <ErrorBanner text={error} />
  const role = data.roles.find((entry) => String(entry.id) === roleId)
    ?? data.roles.find((entry) => !entry.locked)
    ?? data.roles[0]
  if (!role) return null
  const count = (grants: Record<string, Scope>) => Object.keys(grants).length

  return (
    <section className="card glass af-pad af-permissions pm">
      <div className="pm-roles" role="tablist" aria-label="الأدوار">
        {data.roles.map((entry) => <button key={entry.id} type="button" role="tab" aria-selected={entry.id === role.id} disabled={blocked}
          onClick={() => setRoleId(String(entry.id))}>{entry.name}<small className="num">{entry.locked ? 'الكل' : count(entry.grants)}</small></button>)}
      </div>
      <label className="pm-search">
        <Search size={17} aria-hidden="true" />
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث في الصلاحيات: رواتب، حضور، اعتماد…" aria-label="بحث في الصلاحيات" />
      </label>
      <RoleEditor key={role.id} role={role} permissions={data.permissions} query={query.trim()} onSaved={setData} />
    </section>
  )
}

function RoleEditor({ role, permissions, query, onSaved }: { role: RoleGrants; permissions: PermissionDef[]; query: string; onSaved(data: Matrix): void }) {
  const me = useUser()
  const toast = useToast()
  const confirm = useConfirm()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const admin = me.role?.key === 'super_admin'
  const editable = !role.locked && (admin || role.level < (me.role?.level ?? 0))
  const scopeRank: Scope[] = ['own', 'branch', 'all']
  const permitted = (key: string) => admin || !!me.permissions?.[key]
  const shown = permissions.filter((p) => matches(query, p))

  /** Saves one permission at once; the toast offers to take it back. */
  async function put(p: PermissionDef, value: Scope | null, undo = true) {
    const before = role.grants[p.key] ?? null
    setBusy(p.key)
    setError(null)
    try {
      const updated = await api<Matrix>(`/roles/${role.id}/permissions`, { method: 'PATCH', body: { grants: { [p.key]: value } } })
      onSaved(updated)
      const what = value ? `صار كل من دوره «${role.name}» يملك «${p.name}» على ${SCOPE_LABEL[value]}.` : `لم يعد دور «${role.name}» يملك «${p.name}».`
      if (undo) toast(`${what} يصلهم التغيير فوراً.`, 'ok', { label: 'تراجع', run: () => put(p, before, false) })
      else toast('أُعيدت كما كانت')
    } catch (e) {
      setError(e instanceof ApiError ? (Object.values(e.fields)[0] ?? e.message) : 'تعذّر حفظ الصلاحية.')
    } finally {
      setBusy(null)
    }
  }
  async function toggle(p: PermissionDef) {
    const on = !!role.grants[p.key]
    if (!on && SENSITIVE.has(p.key) && !(await confirm({
      title: `منح «${p.name}» لدور ${role.name}؟`,
      message: `${EXPLAIN[p.key] ?? ''} صلاحية حساسة: كل من يحمل هذا الدور سيملكها فوراً.`,
      confirmLabel: 'نعم، امنحها', danger: true,
    }))) return
    const cap = me.permissions?.[p.key]
    await put(p, on ? null : (admin || cap === 'all' ? 'branch' : 'own'))
  }

  if (role.locked) return <p className="pm-note">يملك هذا الدور جميع الصلاحيات تلقائياً، ولا تُعدَّل.</p>
  return (
    <>
      {editable && <p className="pm-note">أي تغيير هنا يُحفظ فوراً ويصل إلى كل من يحمل دور «{role.name}»، ويمكنك التراجع عنه من الرسالة التي تظهر. النطاق: <b>نفسه</b> = بياناته هو فقط، <b>فرعه</b> = فرعه فقط، <b>الكل</b> = كل الفروع.</p>}
      {!editable && <p className="pm-note">تستطيع رؤية صلاحيات هذا الدور فقط؛ تعديلها لمن هو أعلى منه.</p>}
      <ErrorBanner text={error} />
      {shown.length === 0 && <p className="pm-note">لا توجد صلاحية تطابق «{query}».</p>}
      <div className="pm-groups">
        {groupsOf(shown).map(([group, items]) => (
          <section key={group} className="pm-group">
            <h3>{group}<small className="num">{items.filter((p) => role.grants[p.key]).length} / {items.length}</small></h3>
            {items.map((p) => {
              const cap = me.permissions?.[p.key]
              const value = role.grants[p.key]
              const locked = busy !== null || !editable || !permitted(p.key)
              return (
                <div className="pm-row" key={p.key} data-on={!!value || undefined}>
                  <div className="pm-text">
                    <b>{p.name}{SENSITIVE.has(p.key) && <span className="pm-flag">حساسة</span>}</b>
                    <small>{EXPLAIN[p.key] ?? p.name}</small>
                  </div>
                  <div className="pm-ctrl">
                    {value && <div className="pm-scope" role="radiogroup" aria-label={`نطاق ${p.name}`}>
                      {SCOPES.map(([scope, label]) => <button key={scope} type="button" role="radio" aria-checked={value === scope}
                        disabled={locked || (!admin && (!cap || scopeRank.indexOf(scope) > scopeRank.indexOf(cap)))}
                        onClick={() => value !== scope && void put(p, scope)}>{label}</button>)}
                    </div>}
                    <PermissionToggle name={p.name} on={!!value} disabled={locked} toggle={() => void toggle(p)} />
                  </div>
                </div>
              )
            })}
          </section>
        ))}
      </div>
    </>
  )
}

function PersonOverrides({onBlocked}:{onBlocked(v:boolean):void}) {
  const toast = useToast()
  const confirm = useConfirm()
  const me = useUser()
  const users = useLoad<{ users: User[] }>('/users')
  const matrix = useLoad<Matrix>('/permissions')
  const [userId, setUserId] = useState('')
  const [payload, setPayload] = useState<{ role_grants: Record<string, Scope>; overrides: Override[]; effective: Record<string, Scope> } | null>(null)
  const [draft, setDraft] = useState<Record<string, '' | 'deny' | Scope>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!userId) return
    let current = true
    api<NonNullable<typeof payload>>(`/users/${userId}/permissions`).then((p) => {
      if (!current) return
      setPayload(p)
      setDraft(Object.fromEntries(p.overrides.map((o) => [o.key, o.effect === 'deny' ? 'deny' : (o.scope ?? 'branch')])))
    }).catch((e) => {
      if (current) setError(e instanceof ApiError ? e.message : 'تعذّر تحميل صلاحيات الموظف.')
    })
    return () => { current = false }
  }, [userId])

  const admin = me.role?.key === 'super_admin'
  const people = useMemo(() => (users.data?.users ?? []).filter((u) => u.id !== me.id && u.role &&
    u.role.key !== 'super_admin' && (admin || u.role.level < (me.role?.level ?? 0))), [users.data, me, admin])
  const changes = matrix.data?.permissions.filter(({ key }) => {
    const saved = payload?.overrides.find((override) => override.key === key)
    return (draft[key] || '') !== (saved?.effect === 'deny' ? 'deny' : (saved?.scope ?? ''))
  }).length ?? 0
  useEffect(()=>{onBlocked(changes>0 || busy)},[changes,busy,onBlocked])

  async function save() {
    const person = people.find((u) => String(u.id) === userId)
    const lines = (matrix.data?.permissions ?? []).flatMap((p) => {
      const saved = payload?.overrides.find((o) => o.key === p.key)
      const was = saved?.effect === 'deny' ? 'deny' : (saved?.scope ?? '')
      const now = draft[p.key] || ''
      if (now === was) return []
      const result = now === 'deny' ? null : (now || payload?.role_grants[p.key])
      return [result ? `• «${p.name}»: يملكها على ${SCOPE_LABEL[result]}.` : `• «${p.name}»: لا يملكها.`]
    })
    if (!(await confirm({
      title: `حفظ استثناءات ${person?.name ?? 'الموظف'}؟`,
      message: <>بعد الحفظ يصبح:<br />{lines.map((l, i) => <span key={i}>{l}<br /></span>)}يسري التغيير على هذا الشخص وحده، ويتقدّم على صلاحيات دوره.</>,
      confirmLabel: 'حفظ',
    }))) return
    setBusy(true)
    try {
      const overrides = Object.entries(draft).filter(([key, v]) => v && (admin || me.permissions?.[key])).map(([key, v]) => (v === 'deny' ? { key, effect: 'deny' } : { key, effect: 'allow', scope: v }))
      const p = await api<NonNullable<typeof payload>>(`/users/${userId}/permissions`, { method: 'PUT', body: { overrides } })
      setPayload(p)
      toast('تم الحفظ · الاستثناءات الخاصة')
    } catch (e) {
      toast(e instanceof ApiError ? (Object.values(e.fields)[0] ?? e.message) : 'لم يُحفظ', 'danger')
    } finally { setBusy(false) }
  }

  return (
    <div className="card glass af-pad af-permissions">
      <p className="eyebrow">الاستثناء الشخصي: تمنح الموظف صلاحية إضافية على دوره، أو تمنعه من صلاحية في دوره. والاستثناء مقدَّم على الدور.</p>
      <ChoiceField className="input select" value={userId} disabled={busy || changes>0} onChange={(e) => { setPayload(null); setDraft({}); setError(null); setUserId(e.target.value) }} aria-label="اختر الموظف" style={{ maxWidth: 420 }}>
        <option value="">اختر الموظف…</option>
        {people.map((u) => <option key={u.id} value={u.id}>{u.name} · {u.role?.name}{u.branch ? ` · ${u.branch.name}` : ''}</option>)}
      </ChoiceField>
      <ErrorBanner text={error} />
      {payload && matrix.data && (
        <>
          <label className="pm-search">
            <Search size={17} aria-hidden="true" />
            <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث في الصلاحيات…" aria-label="بحث في الصلاحيات" />
          </label>
          <SaveBar count={changes} busy={busy} save={()=>void save()} reset={()=>setDraft(Object.fromEntries(payload.overrides.map(o=>[o.key,o.effect==='deny'?'deny':o.scope??'branch'])))}/>
          <div className="af-permission-overrides"><ScrollTable label="الاستثناءات الفردية"><table className="tbl af-matrix">
            <thead><tr><th>الصلاحية</th><th>من دوره</th><th>استثناء</th><th>النتيجة</th></tr></thead>
            <tbody>
              {matrix.data.permissions.filter((p) => matches(query.trim(), p)).map((p) => {
                const fromRole = payload.role_grants[p.key]
                const choice = draft[p.key]
                const result = choice === 'deny' ? null : choice || fromRole
                const cap = me.permissions?.[p.key]
                const rank: Scope[] = ['own', 'branch', 'all']
                return (
                  <tr key={p.key}>
                    <th scope="row">{p.name}<small className="pm-explain">{EXPLAIN[p.key]}</small></th>
                    <td>{fromRole ? SCOPE_LABEL[fromRole] : '—'}</td>
                    <td>
                      <PermissionToggle name={p.name} on={!!result} disabled={busy || (!admin && !cap)} toggle={()=>setDraft(d=>({...d,[p.key]:result?'deny':fromRole?'':'own'}))}/>
                      <ChoiceField className="input select af-scope" value={draft[p.key] ?? ''} aria-label={`استثناء ${p.name}`} disabled={busy || (!admin && !cap)} data-on={draft[p.key] || undefined}
                        onChange={(e) => setDraft((d) => ({ ...d, [p.key]: e.target.value as '' | 'deny' | Scope }))}>
                        <option value="">بدون استثناء</option>
                        <option value="deny">ممنوع</option>
                        <option value="own" disabled={!admin && (!cap || rank.indexOf('own') > rank.indexOf(cap))}>{SCOPE_LABEL.own}</option>
                        <option value="branch" disabled={!admin && (!cap || rank.indexOf('branch') > rank.indexOf(cap))}>{SCOPE_LABEL.branch}</option>
                        <option value="all" disabled={!admin && (!cap || rank.indexOf('all') > rank.indexOf(cap))}>{SCOPE_LABEL.all}</option>
                      </ChoiceField>
                    </td>
                    <td><b>{result ? SCOPE_LABEL[result] : '—'}</b></td>
                  </tr>
                )
              })}
            </tbody>
          </table></ScrollTable></div>

        </>
      )}
      {!userId && <p className="eyebrow" style={{ marginTop: 12 }}><KeyRound size={14} /> لا يظهر السوبر أدمن هنا لأنه يملك جميع الصلاحيات.</p>}
    </div>
  )
}
