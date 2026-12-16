import { CalendarDays, HandCoins, MinusCircle, PlusCircle, Save, Trash2, Wallet } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { api, ApiError } from '../../api/client'
import { can, useUser } from '../../app/auth'
import { useLoad } from '../../lib/useLoad'
import { Crumbs } from '../../ui/Crumbs'
import { ErrorBanner } from '../../ui/Field'
import { NxAvatar, NxCard } from '../../ui/nx'
import { Loading } from '../../ui/PageHead'
import { Button } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'
import { fmt, monthLabel, STATUS, type Advance, type Batch, type Item } from './lib'
import { cleanSplit, SplitEditor, type SplitRule } from './Split'

interface Sheet {
  batch: Batch; item: Item
  override: { split?: SplitRule[]; daily?: { days: number; rate: number } } | null
  adjustments: Array<{ id: number; type: 'deduction' | 'bonus'; amount: number; reason: string; month: string }>
  advances: Array<Advance & { in_batch: boolean }>
}

/** One person inside a pay batch: how their pay is worked out, and what can be changed for them alone. */
export function PersonPay() {
  const { id, user } = useParams()
  const me = useUser()
  const toast = useToast()
  const base = `/payroll/batches/${id}/people/${user}`
  const { data, error, loading, setData } = useLoad<Sheet>(base)
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [split, setSplit] = useState<SplitRule[]>([])
  const [daily, setDaily] = useState({ on: false, days: '', rate: '' })
  const [adj, setAdj] = useState({ type: 'deduction' as 'deduction' | 'bonus', amount: '', reason: '' })
  const [adv, setAdv] = useState({ amount: '', installment: '', reason: '' })

  useEffect(() => {
    if (!data) return
    setSplit((data.override?.split ?? data.batch.payment_split ?? []) as SplitRule[])
    const d = data.override?.daily
    setDaily(d ? { on: true, days: String(d.days), rate: String(d.rate) } : { on: false, days: String(data.item.details?.present_days ?? ''), rate: '' })
  }, [data])

  if (loading && !data) return <Loading />
  if (!data) return <ErrorBanner text={error} />
  const { batch, item } = data
  const d = item.details
  const draft = batch.status === 'draft'
  const manage = draft && can(me, 'payroll.manage')
  const deductions = can(me, 'payroll.deductions')

  async function call(key: string, path: string, method: string, body?: unknown, done = 'حُفظ وأُعيد الحساب') {
    setBusy(key); setErr(null)
    try {
      setData(await api<Sheet>(path, { method, body }))
      toast(done)
      return true
    } catch (e) {
      setErr(e instanceof ApiError ? (Object.values(e.fields)[0] ?? e.message) : 'لم يُحفظ.')
      return false
    } finally { setBusy(null) }
  }
  const saveOwn = () => call('own', base, 'PATCH', {
    split: cleanSplit(split).length ? cleanSplit(split) : [{ method: 'wallet', percent: 100, amount: null }],
    daily: daily.on && Number(daily.days) > 0 && Number(daily.rate) > 0 ? { days: Number(daily.days), rate: Number(daily.rate) } : null,
  })

  const rows: Array<[string, number, 'plus' | 'minus' | '']> = [
    ['الأساسي', item.base, ''],
    ['العمل الإضافي', item.overtime, 'plus'],
    ['المكافآت', item.bonuses, 'plus'],
    ['الخصومات', item.manual_deductions + item.auto_deductions, 'minus'],
    ['أقساط السلف', item.advance_deduction, 'minus'],
  ]

  return (
    <div className="nx pp">
      <Crumbs trail={[{ label: 'الرواتب', to: '/payroll' }, { label: batch.title, to: `/payroll/${batch.id}` }, { label: item.user?.name ?? '' }]} />
      <section className="pp-hero">
        <NxAvatar name={item.user?.name ?? '؟'} size={56} />
        <div className="pp-who">
          <h1>{item.user?.name}</h1>
          <p>{batch.title} · <span className="pp-status" data-tone={STATUS[batch.status].tone}>{STATUS[batch.status].label}</span></p>
        </div>
        <div className="pp-net"><small>الصافي</small><b className="num">{fmt(item.net)}</b><span>شيكل</span></div>
      </section>
      <ErrorBanner text={err} />
      {!draft && <p className="pm-note">الدفعة {STATUS[batch.status].label}؛ لا يمكن تعديلها. التعديل في الدفعات المسودّة فقط.</p>}

      <div className="pp-grid">
        <NxCard title="تفاصيل الحساب" icon={<CalendarDays size={17} />}>
          {d?.parts && d.parts.length > 0 && <ul className="pp-parts">{d.parts.map((p) => <li key={p.month}><span>{monthLabel(p.month)} · <span className="num">{p.percent}%</span><small>حضور <span className="num">{p.present_days}</span> يوم</small></span><b className="num">{fmt(p.base + p.overtime)}</b></li>)}</ul>}
          <dl className="pp-calc">
            {rows.map(([k, v, tone]) => <div key={k} data-tone={tone || undefined} data-zero={v === 0 || undefined}><dt>{k}</dt><dd className="num">{tone === 'minus' && v ? '−' : tone === 'plus' && v ? '+' : ''}{fmt(v)}</dd></div>)}
            <div className="pp-total"><dt>الصافي</dt><dd className="num">{fmt(item.net)}</dd></div>
          </dl>
          {d?.split && d.split.length > 0 && <div className="pp-split-out">{d.split.map((x) => <span key={x.method}><small>{x.label}</small><b className="num">{fmt(x.amount)}</b></span>)}</div>}
          {d?.notes.map((n, k) => <p key={k} className="af-late">⚠ {n}</p>)}
        </NxCard>

        <NxCard title="طريقة الصرف والمياومة لهذا الموظف" icon={<Wallet size={17} />}>
          <SplitEditor value={split} onChange={setSplit} disabled={!manage} />
          <label className="pp-daily">
            <input type="checkbox" checked={daily.on} disabled={!manage} onChange={(e) => setDaily({ ...daily, on: e.target.checked })} />
            <span>احسب أساسيّه في هذه الدفعة بالمياومة</span>
          </label>
          {daily.on && <div className="pp-daily-f">
            <label className="field"><span>عدد الأيام</span><input className="input num" inputMode="decimal" disabled={!manage} value={daily.days} onChange={(e) => setDaily({ ...daily, days: e.target.value.replace(/[^0-9.]/g, '') })} /></label>
            <span className="pp-x">×</span>
            <label className="field"><span>أجر اليوم (₪)</span><input className="input num" inputMode="decimal" disabled={!manage} value={daily.rate} onChange={(e) => setDaily({ ...daily, rate: e.target.value.replace(/[^0-9.]/g, '') })} /></label>
            <span className="pp-x">=</span><b className="num pp-eq">{fmt((Number(daily.days) || 0) * (Number(daily.rate) || 0))}</b>
          </div>}
          {manage && <Button variant="primary" icon={<Save size={16} />} busy={busy === 'own'} onClick={() => void saveOwn()}>حفظ وإعادة الحساب</Button>}
        </NxCard>

        <NxCard title="خصم أو مكافأة لهذا الموظف" icon={<MinusCircle size={17} />}>
          {data.adjustments.length === 0 ? <p className="eh-muted">لا يوجد.</p> : <ul className="pp-list">
            {data.adjustments.map((a) => <li key={a.id} data-tone={a.type === 'bonus' ? 'plus' : 'minus'}>
              <span><b>{a.type === 'bonus' ? 'مكافأة' : 'خصم'}</b> {a.reason}</span><b className="num">{a.type === 'bonus' ? '+' : '−'}{fmt(a.amount)}</b>
              {manage && <button type="button" className="icon-btn" aria-label="حذف" disabled={!!busy} onClick={() => void call(`d${a.id}`, `${base}/adjustments/${a.id}`, 'DELETE', undefined, 'حُذف')}><Trash2 size={15} /></button>}
            </li>)}
          </ul>}
          {manage && <form className="pp-add" onSubmit={(e) => { e.preventDefault(); void call('adj', `${base}/adjustment`, 'POST', { type: adj.type, amount: Number(adj.amount), reason: adj.reason.trim() }).then((ok) => ok && setAdj({ ...adj, amount: '', reason: '' })) }}>
            <div className="segmented" role="radiogroup">
              {deductions && <button type="button" role="radio" aria-checked={adj.type === 'deduction'} onClick={() => setAdj({ ...adj, type: 'deduction' })}><MinusCircle size={15} /> خصم</button>}
              <button type="button" role="radio" aria-checked={adj.type === 'bonus' || !deductions} onClick={() => setAdj({ ...adj, type: 'bonus' })}><PlusCircle size={15} /> مكافأة</button>
            </div>
            <input className="input num" inputMode="decimal" placeholder="المبلغ ₪" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value.replace(/[^0-9.]/g, '') })} aria-label="المبلغ" />
            <input className="input" placeholder="السبب" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} aria-label="السبب" />
            <Button type="submit" busy={busy === 'adj'} disabled={!Number(adj.amount) || adj.reason.trim().length < 2}>إضافة</Button>
          </form>}
        </NxCard>

        <NxCard title="السلف" icon={<HandCoins size={17} />}>
          {data.advances.length === 0 ? <p className="eh-muted">لا توجد سلف مفتوحة.</p> : <ul className="pp-list">
            {data.advances.map((a) => <li key={a.id}>
              <span><b>سلفة {fmt(a.amount)} ₪</b><small>القسط {fmt(a.installment)} · المتبقي {fmt(a.remaining)}{a.reason ? ` · ${a.reason}` : ''}</small></span>
              {manage && deductions ? <label className="pp-toggle"><input type="checkbox" checked={a.in_batch} disabled={!!busy} onChange={() => void call(`a${a.id}`, `${base}/advances/${a.id}/toggle`, 'POST')} /> يُخصم قسطها هنا</label>
                : <small>{a.in_batch ? 'يُخصم قسطها هنا' : '—'}</small>}
            </li>)}
          </ul>}
          {manage && deductions && <form className="pp-add" onSubmit={(e) => { e.preventDefault(); void call('adv', `${base}/advance`, 'POST', { amount: Number(adv.amount), installment: Number(adv.installment), reason: adv.reason.trim() || null }, 'أُضيفت السلفة وأُخذ أول قسط').then((ok) => ok && setAdv({ amount: '', installment: '', reason: '' })) }}>
            <b className="pp-add-t">سلفة جديدة لهذا الموظف</b>
            <input className="input num" inputMode="decimal" placeholder="مبلغ السلفة ₪" value={adv.amount} onChange={(e) => setAdv({ ...adv, amount: e.target.value.replace(/[^0-9.]/g, '') })} aria-label="مبلغ السلفة" />
            <input className="input num" inputMode="decimal" placeholder="القسط الشهري ₪" value={adv.installment} onChange={(e) => setAdv({ ...adv, installment: e.target.value.replace(/[^0-9.]/g, '') })} aria-label="القسط" />
            <input className="input" placeholder="السبب (اختياري)" value={adv.reason} onChange={(e) => setAdv({ ...adv, reason: e.target.value })} aria-label="السبب" />
            <Button type="submit" busy={busy === 'adv'} disabled={!Number(adv.amount) || !Number(adv.installment) || Number(adv.installment) > Number(adv.amount)}>إضافة السلفة</Button>
          </form>}
        </NxCard>
      </div>
    </div>
  )
}
