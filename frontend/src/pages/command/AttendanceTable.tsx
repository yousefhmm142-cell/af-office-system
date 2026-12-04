import { Building2, ChevronDown, Pencil } from 'lucide-react'
import { Fragment, useState } from 'react'
import { clock12 } from '../../lib/format'
import { NxAvatar } from '../../ui/nx'
import { hm, STATE, type Row } from './CommandCenter'

type Totals = { days: number; late_days: number; late_minutes: number; worked_minutes: number; overtime_minutes: number; pending: number }
type Group = { id: number; rows: Row[] }

const isIn = (r: Row) => r.state === 'present' || r.state === 'late' || r.state === 'left'
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0)

/** The general manager's attendance as one calm table: a line per branch, opening onto its people. */
export function AttendanceTable({ groups, grouped, branchName, period, totals, canManage, onOpen, onEdit }: {
  groups: Group[]; grouped: boolean; branchName: Map<number, string>; period: 'today' | 'week' | 'month'
  totals: Record<string, Totals> | null; canManage(r: Row): boolean; onOpen(id: number): void; onEdit(r: Row): void
}) {
  const [open, setOpen] = useState<Set<number>>(new Set())
  const today = period === 'today'
  const toggle = (id: number) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const all = groups.flatMap((g) => g.rows)

  const head = today
    ? ['الموظف', ...(grouped ? [] : ['الفرع']), 'الدوام', 'الدخول', 'الخروج', 'ساعات العمل', 'الحالة', '']
    : ['الموظف', ...(grouped ? [] : ['الفرع']), 'أيام الحضور', 'مرات التأخير', 'ساعات العمل', 'الإضافي', 'الحالة', '']

  const person = (r: Row) => {
    const st = STATE[r.state]
    const t = totals?.[r.user.id]
    return (
      <tr key={r.user.id} className="nx-tbl-row" tabIndex={0} onClick={() => onOpen(r.user.id)} onKeyDown={(e) => { if (e.key === 'Enter') onOpen(r.user.id) }}>
        <td><span className="nx-tbl-who"><NxAvatar name={r.user.name} size={32} /><span><b>{r.user.name}</b><small>{[r.user.job_title, r.user.department].filter(Boolean).join(' · ') || '—'}</small></span></span></td>
        {!grouped && <td className="nx-tbl-mute">{branchName.get(r.user.branch_id)}</td>}
        {today ? <>
          <td className="nx-tbl-mute">{r.schedule_name ?? '—'}</td>
          <td className="num" dir="ltr">{clock12(r.day?.check_in) || '—'}</td>
          <td className="num" dir="ltr">{clock12(r.day?.check_out) || '—'}</td>
          <td className="num">{r.day ? hm(r.day.worked_minutes) : '—'}{(r.day?.late_minutes ?? 0) > 0 && <em className="nx-tbl-warn"> +{hm(r.day!.late_minutes)} تأخير</em>}</td>
        </> : <>
          <td className="num">{t?.days ?? 0}</td>
          <td className="num" data-warn={(t?.late_days ?? 0) > 0 || undefined}>{t?.late_days ?? 0}{t?.late_minutes ? <small> · {hm(t.late_minutes)}</small> : null}</td>
          <td className="num">{Math.round((t?.worked_minutes ?? 0) / 6) / 10}</td>
          <td className="num">{Math.round((t?.overtime_minutes ?? 0) / 6) / 10}</td>
        </>}
        <td><span className="nx-chip nx-chip-dot" data-hue={st.hue}>{st.label}</span>{r.permission && <span className="nx-chip" data-hue="sky">إذن</span>}</td>
        <td className="nx-tbl-act">{today && canManage(r) && <button type="button" className="nx-icon-btn" onClick={(e) => { e.stopPropagation(); onEdit(r) }} aria-label={`تعديل حضور ${r.user.name}`} title="تسجيل أو تعديل أو اعتماد"><Pencil size={15} /></button>}</td>
      </tr>
    )
  }

  if (!grouped) return (
    <div className="nx-tbl-wrap"><table className="nx-tbl">
      <thead><tr>{head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
      <tbody>{all.map(person)}</tbody>
    </table></div>
  )

  return (
    <div className="nx-tbl-wrap"><table className="nx-tbl nx-tbl-groups">
      <thead><tr>
        <th scope="col">الفرع</th><th scope="col">الحضور</th><th scope="col">متأخرون</th><th scope="col">لم يحضروا</th><th scope="col">في إجازة</th><th scope="col" aria-label="فتح" />
      </tr></thead>
      <tbody>{groups.map((g) => {
        const expected = g.rows.filter((r) => r.state !== 'off' && r.state !== 'leave').length
        const present = g.rows.filter(isIn).length
        const late = g.rows.filter((r) => (r.day?.late_minutes ?? 0) > 0).length
        const out = g.rows.filter((r) => r.state === 'absent' || r.state === 'not_yet').length
        const leave = g.rows.filter((r) => r.state === 'leave').length
        const p = pct(present, expected)
        const isOpen = open.has(g.id)
        return <Fragment key={g.id}>
          <tr className="nx-tbl-row nx-tbl-group" data-open={isOpen || undefined} tabIndex={0} aria-expanded={isOpen}
            onClick={() => toggle(g.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(g.id) } }}>
            <td><span className="nx-tbl-branch"><span className="nx-ico" data-hue="rose"><Building2 size={15} /></span><b>{branchName.get(g.id)}</b><small className="num">{g.rows.length} موظفاً</small></span></td>
            <td><span className="nx-tbl-meter"><span className="num"><b>{present}</b> / {expected}</span><i><b style={{ width: `${p}%` }} data-hue={p >= 80 ? 'mint' : p >= 50 ? 'amber' : 'rose'} /></i><small className="num">{p}%</small></span></td>
            <td className="num" data-warn={late > 0 || undefined}>{late}</td>
            <td className="num" data-bad={out > 0 || undefined}>{out}</td>
            <td className="num">{leave}</td>
            <td className="nx-tbl-act"><ChevronDown size={17} className="nx-tbl-caret" aria-hidden="true" /></td>
          </tr>
          {isOpen && <tr className="nx-tbl-nest"><td colSpan={6}>
            <table className="nx-tbl nx-tbl-inner">
              <thead><tr>{head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
              <tbody>{g.rows.map(person)}</tbody>
            </table>
          </td></tr>}
        </Fragment>
      })}</tbody>
    </table></div>
  )
}
