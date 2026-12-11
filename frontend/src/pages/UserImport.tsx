import { staffCount } from '../lib/format'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api, ApiError } from '../api/client'
import { saveFile } from '../lib/saveFile'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/primitives'
import { useConfirm } from '../ui/Confirm'
import { useToast } from '../ui/Toast'

// Bringing the staff list in from one Excel file: the file's columns are matched to the fields,
// the server checks every row first, then makes the accounts and hands back one sheet per branch
// with the names, usernames and first login codes, for each branch manager.

type Key = 'name' | 'branch' | 'job_title' | 'phone' | 'national_id' | 'status'
const FIELDS: { key: Key; label: string; words: string[]; must?: boolean }[] = [
  { key: 'name', label: 'اسم الموظف', words: ['الاسم', 'اسم', 'الموظف'], must: true },
  { key: 'branch', label: 'الفرع', words: ['الفرع', 'فرع', 'المكتب', 'مكتب'], must: true },
  { key: 'job_title', label: 'الوظيفة', words: ['الوظيفة', 'وظيفة', 'المسمى', 'العمل', 'القسم'] },
  { key: 'phone', label: 'الجوال', words: ['الجوال', 'جوال', 'الهاتف', 'هاتف', 'موبايل'] },
  { key: 'national_id', label: 'رقم الهوية', words: ['الهوية', 'هوية'] },
  { key: 'status', label: 'الحالة (موظف أو متدرب)', words: ['الحالة', 'حالة', 'متدرب', 'الصفة'] },
]

interface Sheet { headers: string[]; rows: string[][] }
interface Line { row: number; name: string; branch: string; branch_id: number | null; status: 'new' | 'created' | 'exists' | 'error'; username?: string; code?: string; job_title?: string | null; error?: string; trainee?: boolean }
interface Result { rows: Line[]; summary: { total: number; new: number; exists: number; errors: number } }

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

async function readSheet(file: File): Promise<Sheet> {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  await book.xlsx.load(await file.arrayBuffer())
  const ws = book.worksheets.find((w) => w.actualRowCount > 1) ?? book.worksheets[0]
  if (!ws) throw new Error('empty')
  const all: string[][] = []
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = []
    for (let c = 1; c <= ws.columnCount; c++) cells.push(String(row.getCell(c).text ?? '').trim())
    if (cells.some(Boolean)) all.push(cells)
  })
  // The header is the first of the top rows that names a known field; otherwise the first row.
  const known = FIELDS.flatMap((f) => f.words)
  let at = all.slice(0, 10).findIndex((r) => r.filter((c) => known.some((w) => c.includes(w))).length >= 2)
  if (at < 0) at = 0
  return { headers: all[at] ?? [], rows: all.slice(at + 1) }
}

function guess(headers: string[]): Record<Key, number> {
  const map = {} as Record<Key, number>
  const taken = new Set<number>()
  for (const f of FIELDS) {
    const i = headers.findIndex((h, n) => !taken.has(n) && f.words.some((w) => h.includes(w)))
    map[f.key] = i
    if (i >= 0) taken.add(i)
  }
  return map
}

async function branchBook(groups: [string, Line[]][], fileTitle: string): Promise<ArrayBuffer> {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  for (const [branch, lines] of groups) {
    const ws = book.addWorksheet(branch.slice(0, 31), { views: [{ rightToLeft: true, state: 'frozen', ySplit: 2 }] })
    ws.columns = [{ width: 6 }, { width: 34 }, { width: 22 }, { width: 14 }, { width: 22 }]
    ws.mergeCells('A1:E1')
    const title = ws.getCell('A1')
    title.value = `حسابات فرع ${branch}`
    title.font = { bold: true, size: 14 }
    title.alignment = { horizontal: 'center' }
    const head = ws.addRow(['#', 'الاسم', 'اسم المستخدم', 'رمز الدخول', 'الوظيفة'])
    head.eachCell((c) => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } }
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8E1B2B' } }
      c.alignment = { horizontal: 'center' }
    })
    lines.forEach((l, i) => {
      const r = ws.addRow([i + 1, l.name, l.username ?? '', l.code ?? '', l.job_title ?? ''])
      r.getCell(3).alignment = { horizontal: 'left' }
      r.getCell(4).alignment = { horizontal: 'center' }
      r.getCell(4).numFmt = '@'
    })
    ws.addRow([])
    ws.addRow(['', 'عند أول دخول يطلب النظام من الموظف تغيير رمزه.'])
  }
  book.title = fileTitle
  return book.xlsx.writeBuffer() as Promise<ArrayBuffer>
}

export function UserImportDialog({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const toast = useToast()
  const confirm = useConfirm()
  const [file, setFile] = useState<File | null>(null)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [map, setMap] = useState<Record<Key, number> | null>(null)
  const [check, setCheck] = useState<Result | null>(null)
  const [made, setMade] = useState<Result | null>(null)
  const [saved, setSaved] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function read(f: File | null) {
    setFile(f); setSheet(null); setMap(null); setCheck(null); setError(null)
    if (!f) return
    if (f.size > 10 * 1024 * 1024) { setError('حجم الملف يتجاوز 10 ميغابايت.'); return }
    setBusy(true)
    try {
      const s = await readSheet(f)
      if (!s.rows.length) throw new Error('empty')
      setSheet(s); setMap(guess(s.headers))
    } catch { setError('تعذّرت قراءة الملف. تأكد أنه ملف Excel (xlsx) سليم وفيه جدول الموظفين.') }
    setBusy(false)
  }

  const payload = useMemo(() => {
    if (!sheet || !map) return []
    const at = (r: string[], k: Key) => (map[k] >= 0 ? r[map[k]] ?? '' : '')
    return sheet.rows.map((r) => Object.fromEntries(FIELDS.map((f) => [f.key, at(r, f.key)])))
      .filter((r) => r.name || r.branch)
  }, [sheet, map])
  const ready = !!map && map.name >= 0 && map.branch >= 0 && payload.length > 0

  async function send(dryRun: boolean) {
    setBusy(true); setError(null)
    try {
      const res = await api<Result>('/users/import', { method: 'POST', body: { dry_run: dryRun, rows: payload } })
      if (dryRun) setCheck(res)
      else { setMade(res); onDone(); toast(`أُنشئ ${res.summary.new} حساباً`) }
    } catch (e) { setError(e instanceof ApiError ? e.message : 'تعذّر الاتصال بالخادم. حاول مرة أخرى.') }
    setBusy(false)
  }

  const groups = useMemo(() => {
    const by = new Map<string, Line[]>()
    for (const l of made?.rows ?? []) if (l.status === 'created') by.set(l.branch, [...(by.get(l.branch) ?? []), l])
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ar'))
  }, [made])

  const perBranch = useMemo(() => {
    const by = new Map<string, { new: number; exists: number }>()
    for (const l of check?.rows ?? []) {
      if (l.status === 'error') continue
      const c = by.get(l.branch) ?? { new: 0, exists: 0 }
      if (l.status === 'exists') c.exists++; else c.new++
      by.set(l.branch, c)
    }
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ar'))
  }, [check])

  async function download(which: string | 'all') {
    const pick = which === 'all' ? groups : groups.filter(([b]) => b === which)
    const name = which === 'all' ? 'حسابات الفروع.xlsx' : `حسابات فرع ${which}.xlsx`
    try {
      await saveFile(await branchBook(pick, name), name, XLSX)
      setSaved((s) => new Set([...s, ...pick.map(([b]) => b)]))
    } catch { toast('لم يُحفظ الملف', 'danger') }
  }

  async function template() {
    const { default: ExcelJS } = await import('exceljs')
    const book = new ExcelJS.Workbook()
    const ws = book.addWorksheet('الموظفون', { views: [{ rightToLeft: true }] })
    ws.columns = FIELDS.map((f) => ({ header: f.label.replace(/ \(.*\)/, ''), width: f.key === 'name' ? 30 : 16 }))
    ws.getRow(1).font = { bold: true }
    ws.addRow(['محمد أحمد سالم', 'غزة', 'محصل', '', '', 'موظف'])
    await saveFile(await book.xlsx.writeBuffer(), 'نموذج استيراد الموظفين.xlsx', XLSX)
  }

  async function close() {
    if (made && groups.some(([b]) => !saved.has(b))
      && !(await confirm({ title: 'لم تحمّل كل الملفات بعد', message: 'رموز الدخول تظهر هنا مرة واحدة فقط. إن أغلقت الآن فستحتاج إلى إعادة تعيين رمز كل موظف من صفحته.', confirmLabel: 'إغلاق على أي حال', danger: true }))) return
    onClose()
  }

  const errors = check?.rows.filter((l) => l.status === 'error') ?? []

  return (
    <Dialog open onClose={() => void close()} title="استيراد الموظفين من Excel" icon={<FileSpreadsheet size={20} />}
      footer={made ? (
        <>
          <Button icon={<Download size={17} />} onClick={() => void download('all')}>كل الفروع في ملف واحد</Button>
          <Button variant="primary" onClick={() => void close()}>تم</Button>
        </>
      ) : (
        <>
          <Button variant="ghost" onClick={onClose}>إلغاء</Button>
          {check ? (
            <Button variant="primary" icon={<Upload size={17} />} busy={busy} disabled={!check.summary.new} onClick={() => void send(false)}>إنشاء {check.summary.new} حساباً</Button>
          ) : (
            <Button variant="primary" busy={busy} disabled={!ready} onClick={() => void send(true)}>فحص الملف</Button>
          )}
        </>
      )}>
      <div className="import-box">
        {!made && !check && (
          <>
            <label className="import-file">
              <b><FileSpreadsheet size={16} className="inline-ico" /> ملف الموظفين (xlsx)</b>
              <input type="file" accept=".xlsx" onChange={(e) => void read(e.target.files?.[0] ?? null)} />
            </label>
            <p className="field-hint">
              يكفي أن يكون في الملف عمودا الاسم والفرع. اسم الفرع كما هو في النظام (مثل: غزة، النصيرات، مخيم 2).{' '}
              <button type="button" className="link-btn" onClick={() => void template()}>تحميل نموذج فارغ</button>
            </p>
            {sheet && map && (
              <>
                <p className="field-hint">قُرئ <b className="num">{payload.length}</b> سطراً. تأكد أن كل حقل مربوط بالعمود الصحيح:</p>
                <div className="import-map">
                  {FIELDS.map((f) => (
                    <label key={f.key} className="field">
                      <span>{f.label}{f.must && ' *'}</span>
                      <select className="input" value={map[f.key]} onChange={(e) => setMap({ ...map, [f.key]: Number(e.target.value) })}>
                        <option value={-1}>— لا يوجد —</option>
                        {sheet.headers.map((h, i) => <option key={i} value={i}>{h || `العمود ${i + 1}`}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
                {payload[0] && <p className="field-hint">أول سطر: {payload[0].name || '—'} · {payload[0].branch || '—'}{payload[0].job_title ? ` · ${payload[0].job_title}` : ''}</p>}
              </>
            )}
            {file && busy && !sheet && <p className="field-hint">جارٍ قراءة الملف…</p>}
          </>
        )}

        {check && !made && (
          <>
            <div className="import-sum">
              <div><b className="num">{check.summary.new}</b><span>حساب جديد</span></div>
              <div><b className="num">{check.summary.exists}</b><span>موجود مسبقاً</span></div>
              <div><b className="num">{check.summary.errors}</b><span>سطر فيه خطأ</span></div>
            </div>
            <table className="import-table">
              <thead><tr><th>الفرع</th><th>جديد</th><th>موجود</th></tr></thead>
              <tbody>{perBranch.map(([b, c]) => <tr key={b}><td>{b}</td><td className="num">{c.new}</td><td className="num">{c.exists}</td></tr>)}</tbody>
            </table>
            {errors.length > 0 && (
              <>
                <p className="field-hint">هذه الأسطر لن تُنشأ. صحّحها في الملف وأعد الاستيراد لاحقاً، فالموجود لا يتكرر:</p>
                <ul className="import-errors">
                  {errors.slice(0, 50).map((l) => <li key={l.row}><span className="num">سطر {l.row}</span> {l.name || '—'} · {l.branch || '—'}: <b>{l.error}</b></li>)}
                  {errors.length > 50 && <li>و{errors.length - 50} أسطر أخرى.</li>}
                </ul>
              </>
            )}
            <p className="field-hint">يُعطى كل حساب جديد رمز دخول من 6 أرقام، ويُطلب من الموظف تغييره عند أول دخول.</p>
            <button type="button" className="link-btn" onClick={() => setCheck(null)}>رجوع لربط الأعمدة</button>
          </>
        )}

        {made && (
          <>
            <p className="field-hint"><b>حمّل ملف كل فرع الآن وسلّمه لمدير الفرع.</b> رموز الدخول تظهر هنا مرة واحدة فقط.</p>
            <ul className="import-files">
              {groups.map(([b, lines]) => (
                <li key={b} data-saved={saved.has(b) || undefined}>
                  <span><b>{b}</b> · <span className="num">{staffCount(lines.length)}</span></span>
                  <Button icon={<Download size={16} />} onClick={() => void download(b)}>{saved.has(b) ? 'حُمّل' : 'تحميل'}</Button>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
    </Dialog>
  )
}
