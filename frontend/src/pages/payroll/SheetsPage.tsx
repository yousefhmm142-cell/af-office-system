import { nfmt } from '../../lib/intl'
import { AlertTriangle, Building2, Download, Landmark, Printer, Sigma } from 'lucide-react'
import { useState } from 'react'
import { useParams } from 'react-router'
import { useLoad } from '../../lib/useLoad'
import { Crumbs } from '../../ui/Crumbs'
import { ErrorBanner } from '../../ui/Field'
import { NxTabs } from '../../ui/nx'
import { Loading, PageHead } from '../../ui/PageHead'
import { Button } from '../../ui/primitives'
import { monthLabel, type Batch } from './lib'

type Line = { user_id: number; name: string; job_title: string | null; department: string | null; base: number; overtime: number; bonuses: number; deductions: number; advance: number; net: number }
type Sum = { count: number; base: number; overtime: number; bonuses: number; deductions: number; advance: number; net: number }
type Transfer = { user_id: number; name: string; branch: string | null; amount: number; method: string | null; provider: string | null; account_number: string | null; holder_name: string | null; holder_national_id: string | null; holder_phone: string | null }
type Data = {
  batch: Batch
  branches: Array<{ branch_id: number | null; branch: string; rows: Line[]; total: Sum }>
  totals: { by_branch: Array<{ branch: string } & Sum>; by_department: Array<{ department: string } & Sum>; by_account: Array<{ provider: string; method: string | null; count: number; total: number }>; all: Sum }
  transfers: Array<{ provider: string; method: string | null; rows: Transfer[]; count: number; total: number }>
  missing_accounts: Array<{ user_id: number; name: string; branch: string | null }>
}
type Tab = 'branches' | 'totals' | 'transfers'

const n = nfmt('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const f = (v: number) => n.format(v)

/** Download rows as a CSV that Excel opens in Arabic. */
function csv(name: string, head: string[], rows: Array<Array<string | number | null>>) {
  const esc = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const text = '﻿' + [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  a.download = `${name}.csv`; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000)
}

/**
 * The three sheets the accountant asks for with every batch. The layout here is a plain, printable
 * version; the final layout will follow the company's own templates.
 */
export function SheetsPage() {
  const { id } = useParams()
  const { data, error, loading } = useLoad<Data>(`/payroll/batches/${id}/sheets`)
  const [tab, setTab] = useState<Tab>('branches')
  if (loading && !data) return <Loading />
  if (!data) return <ErrorBanner text={error} />
  const b = data.batch
  const title = `${b.title} · ${monthLabel(b.month)}`
  const lineHead = ['الموظف', 'المسمى', 'القسم', 'الأساسي', 'الإضافي', 'المكافآت', 'الخصومات', 'قسط السلفة', 'الصافي']
  const lineRow = (l: Line) => [l.name, l.job_title, l.department, l.base, l.overtime, l.bonuses, l.deductions, l.advance, l.net]
  const sumHead = ['العدد', 'الأساسي', 'الإضافي', 'المكافآت', 'الخصومات', 'السلف', 'الصافي']
  const sumRow = (s: Sum) => [s.count, s.base, s.overtime, s.bonuses, s.deductions, s.advance, s.net]

  const download = () => {
    if (tab === 'branches') csv(`كشف-الفروع-${b.month}-${b.id}`, ['الفرع', ...lineHead], data.branches.flatMap((g) => [...g.rows.map((l) => [g.branch, ...lineRow(l)]), [`إجمالي ${g.branch}`, '', '', g.total.base, g.total.overtime, g.total.bonuses, g.total.deductions, g.total.advance, g.total.net]]))
    else if (tab === 'totals') csv(`الإجماليات-${b.month}-${b.id}`, ['البند', ...sumHead], [...data.totals.by_branch.map((r) => [`فرع ${r.branch}`, ...sumRow(r)]), ...data.totals.by_department.map((r) => [`قسم ${r.department}`, ...sumRow(r)]), ['الإجمالي العام', ...sumRow(data.totals.all)]])
    else csv(`كشف-التحويل-${b.month}-${b.id}`, ['المحفظة / البنك', 'الموظف', 'الفرع', 'رقم الحساب', 'صاحب الحساب', 'هوية صاحب الحساب', 'المبلغ'], data.transfers.flatMap((g) => g.rows.map((r) => [g.provider, r.name, r.branch, r.account_number, r.holder_name, r.holder_national_id, r.amount])))
  }

  return (
    <div className="nx ps">
      <Crumbs trail={[{ label: 'الرواتب', to: '/payroll' }, { label: b.title, to: `/payroll/${b.id}` }, { label: 'الكشوف' }]} />
      <PageHead title="كشوف الدفعة" eyebrow={title} actions={<>
        <Button icon={<Download size={17} />} onClick={download}>Excel (CSV)</Button>
        <Button variant="primary" icon={<Printer size={17} />} onClick={() => window.print()}>طباعة</Button>
      </>} />
      {data.missing_accounts.length > 0 && <div className="ps-warn"><AlertTriangle size={18} /><span><b>{data.missing_accounts.length} موظفين بلا حساب صرف مسجّل:</b> {data.missing_accounts.map((m) => m.name).join('، ')}. لن يظهروا كاملين في كشف التحويل حتى تُكمل بياناتهم.</span></div>}
      <NxTabs label="الكشوف" value={tab} onChange={(v) => setTab(v as Tab)} tabs={[
        { key: 'branches', label: 'كشف كل فرع', icon: <Building2 size={16} />, count: data.branches.length },
        { key: 'totals', label: 'الإجماليات', icon: <Sigma size={16} /> },
        { key: 'transfers', label: 'كشف التحويل', icon: <Landmark size={16} /> },
      ]} />

      {tab === 'branches' && data.branches.map((g) => (
        <section key={g.branch} className="ps-sheet">
          <header><h3>كشف رواتب فرع {g.branch}</h3><small>{title} · {g.total.count} موظفاً</small></header>
          <table className="ps-tbl"><thead><tr>{lineHead.map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{g.rows.map((l) => <tr key={l.user_id}><td>{l.name}</td><td>{l.job_title ?? '—'}</td><td>{l.department ?? '—'}</td><td className="num">{f(l.base)}</td><td className="num">{f(l.overtime)}</td><td className="num">{f(l.bonuses)}</td><td className="num">{f(l.deductions)}</td><td className="num">{f(l.advance)}</td><td className="num ps-net">{f(l.net)}</td></tr>)}</tbody>
            <tfoot><tr><td colSpan={3}>الإجمالي</td><td className="num">{f(g.total.base)}</td><td className="num">{f(g.total.overtime)}</td><td className="num">{f(g.total.bonuses)}</td><td className="num">{f(g.total.deductions)}</td><td className="num">{f(g.total.advance)}</td><td className="num ps-net">{f(g.total.net)}</td></tr></tfoot>
          </table>
          <div className="ps-sign"><span>أعدّه: ..................</span><span>دقّقه: ..................</span><span>اعتمده: ..................</span></div>
        </section>
      ))}

      {tab === 'totals' && <section className="ps-sheet">
        <header><h3>الإجماليات</h3><small>{title}</small></header>
        {([['حسب الفرع', data.totals.by_branch.map((r) => [r.branch, r] as const)], ['حسب القسم (الدائرة)', data.totals.by_department.map((r) => [r.department, r] as const)]] as const).map(([h, rows]) => (
          <table key={h} className="ps-tbl"><thead><tr><th>{h}</th>{sumHead.map((x) => <th key={x}>{x}</th>)}</tr></thead>
            <tbody>{rows.map(([k, r]) => <tr key={k}><td>{k}</td>{sumRow(r).map((v, i) => <td key={i} className="num">{i === 0 ? v : f(v)}</td>)}</tr>)}</tbody></table>
        ))}
        <table className="ps-tbl"><thead><tr><th>حسب الحساب (المحفظة / البنك)</th><th>العدد</th><th>المبلغ</th></tr></thead>
          <tbody>{data.totals.by_account.map((r) => <tr key={r.provider}><td>{r.provider}</td><td className="num">{r.count}</td><td className="num">{f(r.total)}</td></tr>)}</tbody></table>
        <div className="ps-grand"><span>الإجمالي العام · {data.totals.all.count} موظفاً</span><b className="num">{f(data.totals.all.net)} ₪</b></div>
      </section>}

      {tab === 'transfers' && data.transfers.map((g) => (
        <section key={g.provider} className="ps-sheet">
          <header><h3>{g.provider}</h3><small>{g.count} تحويلاً · {f(g.total)} ₪</small></header>
          <table className="ps-tbl"><thead><tr><th>الموظف</th><th>الفرع</th><th>رقم الحساب</th><th>صاحب الحساب</th><th>هوية صاحب الحساب</th><th>المبلغ</th></tr></thead>
            <tbody>{g.rows.map((r) => <tr key={r.user_id} data-missing={!r.account_number || undefined}><td>{r.name}</td><td>{r.branch ?? '—'}</td><td className="num" dir="ltr">{r.account_number ?? '—'}</td><td>{r.holder_name ?? '—'}</td><td className="num">{r.holder_national_id ?? '—'}</td><td className="num ps-net">{f(r.amount)}</td></tr>)}</tbody>
            <tfoot><tr><td colSpan={5}>الإجمالي</td><td className="num ps-net">{f(g.total)}</td></tr></tfoot>
          </table>
        </section>
      ))}
    </div>
  )
}
