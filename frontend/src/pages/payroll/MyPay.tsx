import { CalendarDays, ChevronDown, HandCoins, Minus, Plus, Wallet } from 'lucide-react'
import { PayslipActions } from './PayslipActions'
import { useState } from 'react'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { useLoad } from '../../lib/useLoad'
import { ErrorBanner } from '../../ui/Field'
import { NxCard, NxEmpty } from '../../ui/nx'
import { Pill } from '../../ui/primitives'
import { fmt, monthLabel, STATUS, type Advance, type Batch, type Item } from './lib'

type Mine = Item & { batch: Batch }

/** «رواتبي»: every payslip in detail (what it is made of, what was added and taken), and every advance with what is left of it. */
export function MyPay() {
  useDocumentTitle('رواتبي')
  const { data, error, loading, setData } = useLoad<{ items: Mine[]; advances: Advance[] }>('/payroll/mine')
  const [open, setOpen] = useState<number | null>(null)
  const items = data?.items ?? []
  const advances = data?.advances ?? []
  const year = new Date().getFullYear().toString()
  const paid = items.filter((i) => i.batch.status === 'paid')
  const waiting = items.filter((i) => i.batch.status === 'approved')
  const owed = advances.reduce((s, a) => s + a.remaining, 0)
  const shown = open ?? items[0]?.id ?? null

  return (
    <div className="nx mp">
      <header className="rq-head"><h1>رواتبي</h1><p>كشف مفصّل لكل دفعة: ممّ يتكوّن راتبك، وما أُضيف إليه وما خُصم منه، وكيف يُصرف لك.</p></header>
      <ErrorBanner text={error} />
      {loading && !data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" /> : <>
        <div className="mp-stats">
          <div className="mp-stat" data-hue="mint"><small>صُرف لك في {year}</small><b className="num">{fmt(paid.filter((i) => i.batch.month.startsWith(year)).reduce((s, i) => s + i.net, 0))}</b><span>شيكل · {paid.length} دفعة مصروفة</span></div>
          <div className="mp-stat" data-hue="sky"><small>معتمد بانتظار الصرف</small><b className="num">{fmt(waiting.reduce((s, i) => s + i.net, 0))}</b><span>شيكل · {waiting.length} دفعة</span></div>
          <div className="mp-stat" data-hue={owed > 0 ? 'amber' : 'slate'}><small>المتبقي من السلف</small><b className="num">{fmt(owed)}</b><span>شيكل · {advances.filter((a) => a.remaining > 0).length} سلفة قائمة</span></div>
        </div>

        {items.length === 0 ? <NxEmpty icon={<Wallet size={24} />} title="لا توجد دفعات بعد" text="تظهر هنا كشوف رواتبك بعد اعتمادها." />
          : <div className="mp-list">
            {items.map((i) => <Slip key={i.id} item={i} open={shown === i.id} onToggle={() => setOpen(shown === i.id ? -1 : i.id)}
              onChange={(next) => setData((d) => d && ({ ...d, items: d.items.map((x) => x.id === next.id ? { ...x, ...next } : x) }))} />)}
          </div>}

        {advances.length > 0 && <NxCard title="السلف التي أخذتها" icon={<HandCoins size={17} />}>
          <ul className="mp-adv">
            {advances.map((a) => {
              const pct = a.amount > 0 ? Math.round((a.paid / a.amount) * 100) : 100
              return <li key={a.id}>
                <span className="mp-adv-h"><b>سلفة <span className="num">{fmt(a.amount)}</span> شيكل</b><small>{a.reason ?? 'بلا سبب مذكور'} · تبدأ أقساطها من {monthLabel(a.start_month)}</small></span>
                <span className="mp-adv-bar" role="img" aria-label={`سُدّد ${pct}%`}><i style={{ inlineSize: `${pct}%` }} /></span>
                <span className="mp-adv-n">
                  <span>سُدّد <b className="num">{fmt(a.paid)}</b></span>
                  <span>المتبقي <b className="num">{fmt(a.remaining)}</b></span>
                  <span>القسط <b className="num">{fmt(a.installment)}</b></span>
                </span>
                {a.remaining <= 0 && <span className="nx-chip" data-hue="mint">سُدّدت بالكامل</span>}
              </li>
            })}
          </ul>
        </NxCard>}
      </>}
    </div>
  )
}

function Slip({ item: i, open, onToggle, onChange }: { item: Mine; open: boolean; onToggle(): void; onChange(next: Item): void }) {
  const d = i.details
  const parts = d?.parts?.length ? d.parts : null
  const bonuses = d?.adjustments.filter((a) => a.type === 'bonus') ?? []
  const deductions = d?.adjustments.filter((a) => a.type === 'deduction') ?? []
  const added = i.overtime + i.bonuses
  const taken = i.auto_deductions + i.manual_deductions + i.advance_deduction
  return (
    <section className="mp-slip" data-open={open || undefined}>
      <button type="button" className="mp-slip-head" aria-expanded={open} onClick={onToggle}>
        <span className="mp-slip-t"><small>{parts ? parts.map((p) => `${monthLabel(p.month)} ${p.percent}%`).join(' + ') : `${monthLabel(i.batch.month)} · ${i.batch.percent}%`}</small><b>{i.batch.title}</b></span>
        <Pill tone={STATUS[i.batch.status].tone}>{STATUS[i.batch.status].label}</Pill>
        <span className="mp-net"><b className="num">{fmt(i.net)}</b><small>شيكل صافي</small></span>
        <ChevronDown size={18} className="af-chev" aria-hidden="true" />
      </button>
      {open && <div className="mp-body">
        <div className="mp-cols">
          <div className="mp-col">
            <h4>الأساس</h4>
            <p><span>راتبك {i.salary_type === 'daily' ? 'اليومي' : i.salary_type === 'hourly' ? 'بالساعة' : 'الشهري'}</span><b className="num">{fmt(i.salary_amount)}</b></p>
            {d?.daily && <p><span>مياومة: {d.daily.days} يوم × {fmt(d.daily.rate)}</span><b className="num">{fmt(d.daily.days * d.daily.rate)}</b></p>}
            {parts ? parts.map((p, k) => <p key={k}><span>{monthLabel(p.month)} ({p.percent}%)</span><b className="num">{fmt(p.base)}</b></p>)
              : <p><span>{monthLabel(i.batch.month)} ({i.batch.percent}%)</span><b className="num">{fmt(i.base)}</b></p>}
            <p className="mp-total"><span>الأساسي المستحق</span><b className="num">{fmt(i.base)}</b></p>
          </div>
          <div className="mp-col plus">
            <h4><Plus size={14} aria-hidden="true" /> الإضافات</h4>
            {i.overtime > 0 && <p><span>عمل إضافي ({d?.overtime_minutes ?? 0} دقيقة)</span><b className="num">{fmt(i.overtime)}</b></p>}
            {bonuses.map((a, k) => <p key={k}><span>مكافأة: {a.reason}</span><b className="num">{fmt(a.amount)}</b></p>)}
            {added === 0 && <p className="mp-none">لا إضافات في هذه الدفعة.</p>}
            <p className="mp-total"><span>مجموع الإضافات</span><b className="num">+{fmt(added)}</b></p>
          </div>
          <div className="mp-col minus">
            <h4><Minus size={14} aria-hidden="true" /> الخصومات</h4>
            {i.auto_deductions > 0 && <p><span>تأخير وغياب</span><b className="num">{fmt(i.auto_deductions)}</b></p>}
            {deductions.map((a, k) => <p key={k}><span>خصم: {a.reason}</span><b className="num">{fmt(a.amount)}</b></p>)}
            {d?.advances?.length ? d.advances.map((a, k) => <p key={k}><span>قسط سلفة {fmt(a.total)}{a.reason ? ` (${a.reason})` : ''} · يتبقى {fmt(a.left_after)}</span><b className="num">{fmt(a.amount)}</b></p>)
              : i.advance_deduction > 0 && <p><span>قسط السلفة</span><b className="num">{fmt(i.advance_deduction)}</b></p>}
            {taken === 0 && <p className="mp-none">لا خصومات في هذه الدفعة.</p>}
            <p className="mp-total"><span>مجموع الخصومات</span><b className="num">−{fmt(taken)}</b></p>
          </div>
        </div>
        <div className="mp-eq" aria-label="المعادلة">
          <span><small>الأساسي</small><b className="num">{fmt(i.base)}</b></span><i>+</i>
          <span><small>الإضافات</small><b className="num">{fmt(added)}</b></span><i>−</i>
          <span><small>الخصومات</small><b className="num">{fmt(taken)}</b></span><i>=</i>
          <span className="mp-eq-net"><small>الصافي</small><b className="num">{fmt(i.net)}</b></span>
        </div>
        {d?.split && d.split.length > 0 && <div className="mp-split">
          <h4>كيف يُصرف لك</h4>
          <div>{d.split.map((s, k) => <span key={k} className="mp-split-i"><small>{s.label}</small><b className="num">{fmt(s.amount)}</b></span>)}</div>
        </div>}
        {d && <p className="mp-att"><CalendarDays size={15} aria-hidden="true" /> حضور {d.present_days} يوماً · غياب {d.absent_days} · تأخير {d.late_minutes} دقيقة · إضافي {d.overtime_minutes} دقيقة</p>}
        {d?.notes?.length ? <ul className="mp-notes">{d.notes.map((n, k) => <li key={k}>{n}</li>)}</ul> : null}
        <PayslipActions item={i} onChange={onChange} />
      </div>}
    </section>
  )
}
