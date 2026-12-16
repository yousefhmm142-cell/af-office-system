import { dtf } from '../../lib/intl'
import { Printer } from 'lucide-react'
import { useParams } from 'react-router'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { useLoad } from '../../lib/useLoad'
import { Crumbs } from '../../ui/Crumbs'
import { ErrorBanner } from '../../ui/Field'
import { Loading } from '../../ui/PageHead'
import { Button } from '../../ui/primitives'
import { money } from './lib'

const fullDate = (iso: string) => dtf('ar-EG-u-nu-latn-ca-gregory', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso.slice(0, 10)}T12:00:00Z`))

type Doc = {
  kind: 'employment_letter' | 'salary_certificate'; title: string; company: string; number: string; issued_at: string
  addressee: string | null; purpose: string | null
  employee: { name: string; code: string; job: string | null; branch: string | null; start_date: string | null }
  salary: { amount: number; type: string } | null
}
const SALARY_TYPE: Record<string, string> = { monthly: 'شهري', daily: 'يومي', hourly: 'بالساعة' }

/** The official letter for an approved request, laid out for A4 paper. */
export function RequestDocument() {
  const { id } = useParams()
  const { data, error, loading } = useLoad<Doc>(`/requests/${id}/document`)
  useDocumentTitle(data ? `${data.title} · ${data.employee.name}` : 'مستند')
  if (loading && !data) return <Loading />
  return (
    <div className="nx rdoc">
      <Crumbs trail={[{ label: 'طلباتي', to: '/requests' }, { label: data?.title ?? 'مستند' }]} />
      <ErrorBanner text={error} />
      {data && <>
        <div className="rdoc-bar no-print"><Button variant="primary" icon={<Printer size={17} />} onClick={() => window.print()}>طباعة / حفظ PDF</Button></div>
        <article className="rdoc-paper print-sheet-doc">
          <header className="rdoc-head">
            <img src="/logo.webp" alt="" />
            <div><b>شركة {data.company}</b><small>للتجارة والاستيراد · قطاع غزة</small></div>
            <dl><div><dt>الرقم</dt><dd className="num" dir="ltr">{data.number}</dd></div><div><dt>التاريخ</dt><dd>{fullDate(data.issued_at)}</dd></div></dl>
          </header>
          <h1>{data.title}</h1>
          {data.addressee && <p className="rdoc-to">إلى السادة / <b>{data.addressee}</b> المحترمين</p>}
          <p className="rdoc-greet">تحية طيبة وبعد،</p>
          <p className="rdoc-body">
            تشهد شركة {data.company} بأن السيد/ة <b>{data.employee.name}</b>
            {data.employee.job && <> يعمل لدينا بوظيفة <b>{data.employee.job}</b></>}
            {data.employee.branch && <> في فرع <b>{data.employee.branch}</b></>}
            {data.employee.start_date && <> منذ <b>{fullDate(data.employee.start_date)}</b></>}
            {data.employee.start_date ? '، ولا يزال على رأس عمله حتى تاريخه.' : '، ولا يزال على رأس عمله.'}
            {data.kind === 'salary_certificate' && data.salary && <> ويتقاضى راتباً {SALARY_TYPE[data.salary.type] ?? ''} قدره <b className="num">{money(data.salary.amount)}</b> شيكل.</>}
          </p>
          <p className="rdoc-body">{data.kind === 'salary_certificate' ? 'وقد أُعطيت هذه الشهادة' : 'وقد أُعطي هذا الخطاب'} بناءً على طلبه{data.purpose ? <> لغرض: <b>{data.purpose}</b></> : ''}، دون أدنى مسؤولية على الشركة.</p>
          <footer className="rdoc-sign">
            <div><b>شؤون الموظفين</b><span>التوقيع: ....................</span></div>
            <div><b>الختم</b><span className="rdoc-stamp" /></div>
          </footer>
          <p className="rdoc-code">رقم الموظف: <span className="num" dir="ltr">{data.employee.code}</span></p>
        </article>
      </>}
    </div>
  )
}
