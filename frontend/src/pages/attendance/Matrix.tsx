import { FileSpreadsheet, Printer, Search, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { scopeOf, useUser } from '../../app/auth'
import { clock12 } from '../../lib/format'
import { saveFile } from '../../lib/saveFile'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { useLoad } from '../../lib/useLoad'
import { ChoiceField } from '../../ui/ChoiceField'
import { Crumbs } from '../../ui/Crumbs'
import { Dialog } from '../../ui/Dialog'
import { ErrorBanner } from '../../ui/Field'
import { MonthField } from '../../ui/MonthField'
import { NxEmpty } from '../../ui/nx'
import { Button } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'
import { DAY_STATUS, dayStatus, longDay, minutes, monthTitle } from '../self/lib'

type Cell = { date: string; status: string; in: string | null; out: string | null; late_min: number; note: string | null }
type Row = { user: { id: number; name: string; code: string; branch: string | null; department: string | null }; cells: Cell[]; totals: { present: number; late: number; absent: number; leave: number; permission: number; missing: number; late_minutes: number; worked_minutes: number } }
type Matrix = { month: string; days: Array<{ date: string; dow: number; holiday: string | null }>; rows: Row[] }

// dow: 1 = Monday … 7 = Sunday.
const DOW = ['', 'ن', 'ث', 'ر', 'خ', 'ج', 'س', 'ح']
const KEY_ORDER = ['present', 'late', 'missing', 'absent', 'leave', 'leave_pending', 'permission', 'holiday', 'off'] as const
const problem = (r: Row) => r.totals.absent + r.totals.missing + r.totals.late > 0

/** «كشف الحضور الشهري»: employees down, days across, a small coloured cell for each day. */
export function AttendanceMatrix() {
  useDocumentTitle('كشف الحضور الشهري')
  const me = useUser()
  const toast = useToast()
  const all = scopeOf(me, 'attendance.view') === 'all'
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [branch, setBranch] = useState('')
  const [dept, setDept] = useState('')
  const [q, setQ] = useState('')
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [open, setOpen] = useState<{ row: Row; cell: Cell } | null>(null)
  const branches = useLoad<{ branches: Array<{ id: number; name: string }> }>(all ? '/branches' : null)
  const { data, error, loading } = useLoad<Matrix>(`/attendance/matrix?month=${month}${branch ? `&branch_id=${branch}` : ''}`)

  const depts = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.user.department).filter(Boolean) as string[])].sort(), [data])
  const rows = useMemo(() => (data?.rows ?? []).filter((r) => (!dept || r.user.department === dept)
    && (!q.trim() || r.user.name.includes(q.trim()) || r.user.code.includes(q.trim()))
    && (!onlyProblems || problem(r))), [data, dept, q, onlyProblems])
  const days = data?.days ?? []
  const used = new Set(rows.flatMap((r) => r.cells.map((c) => c.status)))

  async function excel() {
    if (!data) return
    try {
      const { Workbook } = await import('exceljs')
      const wb = new Workbook()
      const ws = wb.addWorksheet('كشف الحضور', { views: [{ rightToLeft: true, state: 'frozen', xSplit: 1, ySplit: 1 }] })
      ws.addRow(['الموظف', 'الفرع', ...days.map((d) => Number(d.date.slice(8))), 'حضور', 'تأخير', 'غياب', 'إجازة', 'إذن', 'ناقصة', 'دقائق التأخير', 'ساعات العمل']).font = { bold: true }
      rows.forEach((r) => ws.addRow([r.user.name, r.user.branch ?? '', ...r.cells.map((c) => dayStatus(c.status).short),
        r.totals.present, r.totals.late, r.totals.absent, r.totals.leave, r.totals.permission, r.totals.missing, r.totals.late_minutes, Math.round(r.totals.worked_minutes / 6) / 10]))
      ws.getColumn(1).width = 28
      ws.getColumn(2).width = 14
      days.forEach((_, i) => { ws.getColumn(i + 3).width = 4 })
      await saveFile(await wb.xlsx.writeBuffer(), `كشف-الحضور-${month}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    } catch {
      toast('تعذّر تجهيز ملف Excel.', 'danger')
    }
  }

  return (
    <div className="nx mx">
      <Crumbs trail={[{ label: all ? 'حضور الفروع' : 'الحضور', to: '/attendance' }, { label: 'كشف الشهر' }]} />
      <header className="mx-head">
        <div><h1>كشف الحضور الشهري</h1><p>{monthTitle(month)} · كل موظف في سطر، وكل يوم في خانة. اضغط على أي خانة لرؤية تفاصيل اليوم.</p></div>
        <div className="mx-tools no-print">
          <Button icon={<Printer size={17} />} disabled={!rows.length} onClick={() => window.print()}>طباعة</Button>
          <Button variant="primary" icon={<FileSpreadsheet size={17} />} disabled={!rows.length} onClick={() => void excel()}>Excel</Button>
        </div>
      </header>

      <div className="mx-filters no-print">
        <MonthField value={month} onChange={setMonth} back={24} ahead={0} className="input select" aria-label="الشهر" />
        {all && <ChoiceField className="input select" value={branch} onChange={(e) => setBranch(e.target.value)} aria-label="الفرع">
          <option value="">كل الفروع</option>{branches.data?.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </ChoiceField>}
        {depts.length > 1 && <ChoiceField className="input select" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="القسم">
          <option value="">كل الأقسام</option>{depts.map((d) => <option key={d} value={d}>{d}</option>)}
        </ChoiceField>}
        <label className="pm-search mx-search"><Search size={16} aria-hidden="true" /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث باسم الموظف" aria-label="بحث" /></label>
        <button type="button" className="mx-problems" aria-pressed={onlyProblems} onClick={() => setOnlyProblems(!onlyProblems)}><TriangleAlert size={15} aria-hidden="true" /> المشاكل فقط</button>
      </div>

      <ul className="mx-legend" aria-label="مفتاح الألوان">
        {KEY_ORDER.filter((k) => used.has(k)).map((k) => <li key={k}><i data-hue={DAY_STATUS[k]!.hue}>{DAY_STATUS[k]!.short}</i>{DAY_STATUS[k]!.label}</li>)}
      </ul>

      <ErrorBanner text={error} />
      {loading && !data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" style={{ blockSize: 320 }} />
        : rows.length === 0 ? <NxEmpty icon={<Search size={22} />} title={onlyProblems ? 'لا توجد مشاكل في هذا الشهر' : 'لا يوجد موظفون يطابقون البحث'} />
        : <div className="mx-scroll" tabIndex={0} role="region" aria-label="الكشف">
          <table className="mx-table">
            <thead><tr>
              <th scope="col" className="mx-name">الموظف</th>
              {days.map((d) => <th key={d.date} scope="col" data-weekend={d.dow === 5 || undefined} data-holiday={d.holiday ? true : undefined} title={d.holiday ?? longDay(d.date)}>
                <span className="num">{Number(d.date.slice(8))}</span><small>{DOW[d.dow]}</small></th>)}
              <th scope="col" className="mx-tot">حضور</th><th scope="col" className="mx-tot">تأخير</th><th scope="col" className="mx-tot">غياب</th><th scope="col" className="mx-tot">إجازة</th><th scope="col" className="mx-tot">ساعات</th>
            </tr></thead>
            <tbody>{rows.map((r) => <tr key={r.user.id}>
              <th scope="row" className="mx-name"><b>{r.user.name}</b><small>{[r.user.branch, r.user.department].filter(Boolean).join(' · ')}</small></th>
              {r.cells.map((c) => {
                const s = dayStatus(c.status)
                const blank = c.status === 'future' || c.status === 'off'
                return <td key={c.date}><button type="button" className="mx-cell" data-hue={blank ? undefined : s.hue} data-blank={blank || undefined}
                  title={`${longDay(c.date)} · ${s.label}${c.in ? ` · ${clock12(c.in)}` : ''}${c.out ? ` – ${clock12(c.out)}` : ''}`}
                  aria-label={`${r.user.name} · ${longDay(c.date)} · ${s.label}`} onClick={() => setOpen({ row: r, cell: c })}>{s.short}</button></td>
              })}
              <td className="mx-tot num">{r.totals.present}</td>
              <td className="mx-tot num" data-warn={r.totals.late > 0 || undefined}>{r.totals.late}</td>
              <td className="mx-tot num" data-bad={r.totals.absent > 0 || undefined}>{r.totals.absent}</td>
              <td className="mx-tot num">{r.totals.leave}</td>
              <td className="mx-tot num">{Math.round(r.totals.worked_minutes / 60)}</td>
            </tr>)}</tbody>
          </table>
        </div>}

      {open && <Dialog open onClose={() => setOpen(null)} title={open.row.user.name} subtitle={longDay(open.cell.date)}>
        <dl className="mx-day">
          <div><dt>الحالة</dt><dd><span className="nx-chip nx-chip-dot" data-hue={dayStatus(open.cell.status).hue}>{dayStatus(open.cell.status).label}</span></dd></div>
          <div><dt>الحضور</dt><dd className="num">{clock12(open.cell.in) || '—'}</dd></div>
          <div><dt>الانصراف</dt><dd className="num">{clock12(open.cell.out) || '—'}</dd></div>
          <div><dt>التأخير</dt><dd className="num">{open.cell.late_min ? minutes(open.cell.late_min) : '—'}</dd></div>
          {open.cell.note && <div className="mx-note"><dt>ملاحظة</dt><dd>{open.cell.note}</dd></div>}
        </dl>
      </Dialog>}
    </div>
  )
}
