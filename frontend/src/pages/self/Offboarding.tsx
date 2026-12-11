import { Banknote, CalendarX2, Palmtree, Stamp, UserMinus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, ApiError } from '../../api/client'
import { todayISO } from '../../lib/dates'
import { useLoad } from '../../lib/useLoad'
import { Dialog } from '../../ui/Dialog'
import { ErrorBanner, Field } from '../../ui/Field'
import { Button } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'
import { money, shortDay } from './lib'

type Preview = {
  employee: { id: number; name: string; branch: string | null; status: string; hire_date: string | null; last_day: string | null }
  unpaid: { from: string; to: string; calendar_days: number; attended_days: number }
  leave: { year: number; entitled: number | null; used: number; remaining: number | null }
  advances: Array<{ id: number; amount: number; remaining: number }>
  advances_remaining: number
  custody: { seals_in_hand: number }
  reasons: Record<string, string>
}

/** «إنهاء الخدمة»: shows what the last day means (unpaid days, leave balance, advances, seals in hand), then asks for the reason and the day. */
export function OffboardingDialog({ userId, onClose, onDone }: { userId: number; onClose(): void; onDone(): void }) {
  const toast = useToast()
  const [lastDay, setLastDay] = useState(todayISO())
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [step, setStep] = useState<'preview' | 'confirm'>('preview')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const { data, error: loadError, loading } = useLoad<Preview>(`/employees/${userId}/offboarding?last_day=${lastDay}`)
  useEffect(() => { if (data && !reason) setReason(Object.keys(data.reasons)[0] ?? '') }, [data]) // eslint-disable-line react-hooks/exhaustive-deps

  async function end() {
    setBusy(true); setError(null); setFields({})
    try {
      await api(`/employees/${userId}/offboarding`, { method: 'POST', body: { last_day: lastDay, reason, note: note.trim() || null } })
      toast('أُنهيت خدمة الموظف وأُوقف حسابه')
      onDone()
    } catch (e) {
      if (e instanceof ApiError) { setFields(e.fields); if (!Object.keys(e.fields).length) setError(e.message) } else setError('تعذّر إنهاء الخدمة.')
    } finally { setBusy(false) }
  }

  const warn = !!data && (data.advances_remaining > 0 || data.custody.seals_in_hand > 0)
  return (
    <Dialog open onClose={() => !busy && onClose()} title="إنهاء الخدمة" subtitle={data?.employee.name} icon={<UserMinus size={20} />}
      footer={step === 'preview'
        ? <><Button onClick={onClose}>إلغاء</Button><Button variant="primary" disabled={!data || !lastDay} onClick={() => setStep('confirm')}>متابعة</Button></>
        : <><Button onClick={() => setStep('preview')} disabled={busy}>رجوع</Button><Button variant="danger" busy={busy} disabled={!reason} onClick={() => void end()}>تأكيد إنهاء الخدمة</Button></>}>
      <ErrorBanner text={loadError ?? error} />
      {step === 'preview' ? <div className="ob">
        <Field label="آخر يوم عمل" error={fields.last_day}>{(id) => <input id={id} type="date" className="input num" value={lastDay} onChange={(e) => setLastDay(e.target.value)} />}</Field>
        {loading && !data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" /> : data && <ul className="ob-list">
          <li><CalendarX2 size={18} aria-hidden="true" /><span><b>الأيام غير المدفوعة</b><small>من {shortDay(data.unpaid.from)} إلى {shortDay(data.unpaid.to)}: <span className="num">{data.unpaid.calendar_days}</span> يوماً في التقويم، حضر منها <span className="num">{data.unpaid.attended_days}</span>.</small></span></li>
          <li><Palmtree size={18} aria-hidden="true" /><span><b>رصيد الإجازة {data.leave.year}</b><small>{data.leave.entitled == null ? 'لم يُحدَّد الرصيد' : <>المتبقي <span className="num">{data.leave.remaining}</span> من <span className="num">{data.leave.entitled}</span> يوماً (استخدم <span className="num">{data.leave.used}</span>).</>}</small></span></li>
          <li data-warn={data.advances_remaining > 0 || undefined}><Banknote size={18} aria-hidden="true" /><span><b>السلف القائمة</b>
            <small>{data.advances.length === 0 ? 'لا توجد سلف عليه.' : <>المتبقي عليه <span className="num">{money(data.advances_remaining)}</span> شيكل في {data.advances.length === 1 ? 'سلفة' : <><span className="num">{data.advances.length}</span> سلف</>}.</>}</small></span></li>
          <li data-warn={data.custody.seals_in_hand > 0 || undefined}><Stamp size={18} aria-hidden="true" /><span><b>العهدة</b><small>{data.custody.seals_in_hand ? <>بحوزته <span className="num">{data.custody.seals_in_hand}</span> ختماً لم يُسلَّم.</> : 'لا أختام بحوزته.'}</small></span></li>
        </ul>}
        {warn && <p className="banner warn" role="status">راجع السلف والعهدة قبل المتابعة؛ إنهاء الخدمة يوقف حسابه فوراً.</p>}
      </div> : <div className="ob">
        <p className="eh-muted">آخر يوم عمل: <b className="num">{shortDay(lastDay)}</b>. يُوقف حساب {data?.employee.name} ولا يستطيع الدخول بعد ذلك.</p>
        <Field label="سبب إنهاء الخدمة" error={fields.reason}>{(id) => <select id={id} className="input select" value={reason} onChange={(e) => setReason(e.target.value)}>
          {Object.entries(data?.reasons ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <Field label="ملاحظة (اختيارية)" error={fields.note}>{(id) => <textarea id={id} className="input" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
      </div>}
    </Dialog>
  )
}
