import { FileSpreadsheet, FileText } from 'lucide-react'
import { useState, type RefObject } from 'react'
import { saveFile } from '../../lib/saveFile'
import { useToast } from '../../ui/Toast'

export type SheetRows = { title: string; headers: string[]; rows: Array<Array<string | number | null>> }

const excelMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** Excel with one tab per table (a summary, then each branch), or a PDF of what is on screen. */
export function OpsExport({ name, sheets, page }: { name: string; sheets: () => SheetRows[]; page: RefObject<HTMLElement | null> }) {
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null)
  const toast = useToast()
  async function excel() {
    setBusy('xlsx')
    try {
      const { Workbook } = await import('exceljs')
      const book = new Workbook()
      for (const s of sheets()) {
        const ws = book.addWorksheet(s.title.slice(0, 31).replace(/[\\/*?:[\]]/g, ' '), { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] })
        s.headers.forEach((h, i) => { ws.getColumn(i + 1).width = i === 0 ? 24 : Math.max(14, h.length + 4) })
        ws.addRow(s.headers)
        s.rows.forEach((r) => ws.addRow(r.map((v) => v ?? '—')))
        ws.eachRow((row, i) => {
          row.height = i === 1 ? 28 : 22
          row.eachCell((cell) => {
            cell.font = { name: 'Arial', size: 11, bold: i === 1, color: { argb: i === 1 ? 'FFFFFFFF' : 'FF262126' } }
            cell.alignment = { horizontal: 'center', vertical: 'middle' }
            if (i === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8E1B2B' } }
            else if (i % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8F5F3' } }
          })
        })
      }
      await saveFile(await book.xlsx.writeBuffer(), `${name}.xlsx`, excelMime)
    } catch { toast('تعذّر إنشاء ملف Excel. حاول مرة أخرى.', 'danger') } finally { setBusy(null) }
  }
  async function pdf() {
    if (!page.current) return
    setBusy('pdf')
    try {
      const { sheetToPdf } = await import('../../lib/sheetPdf')
      await saveFile(await sheetToPdf(page.current), `${name}.pdf`, 'application/pdf')
    } catch { toast('تعذّر إنشاء ملف PDF. حاول مرة أخرى.', 'danger') } finally { setBusy(null) }
  }
  return <div className="op-export" role="group" aria-label="تصدير التقرير">
    <button type="button" onClick={excel} disabled={busy !== null} aria-busy={busy === 'xlsx'}><FileSpreadsheet size={16} />{busy === 'xlsx' ? 'جارٍ التجهيز…' : 'Excel'}</button>
    <button type="button" onClick={pdf} disabled={busy !== null} aria-busy={busy === 'pdf'}><FileText size={16} />{busy === 'pdf' ? 'جارٍ التجهيز…' : 'PDF'}</button>
  </div>
}
