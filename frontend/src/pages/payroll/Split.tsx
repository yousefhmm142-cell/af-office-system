import { Banknote, Plus, Smartphone, X } from 'lucide-react'
import type { ReactNode } from 'react'

/** Pay goes out two ways: the wallet (the default, it takes whatever is left) and cash. «bank» is from older batches and counts as the wallet. */
export type SplitRule = { method: 'cash' | 'wallet' | 'bank'; percent?: number | null; amount?: number | null }
export const METHODS: Array<[SplitRule['method'], string, ReactNode]> = [
  ['wallet', 'محفظة', <Smartphone key="w" size={16} />],
  ['cash', 'كاش', <Banknote key="c" size={16} />],
]
export const methodLabel = (m: string) => (m === 'cash' ? 'كاش' : 'محفظة')

/** The wallet by default; a cash part (a percent of the net or a fixed amount) can be added next to it. */
export function SplitEditor({ value, onChange, disabled }: { value: SplitRule[]; onChange(v: SplitRule[]): void; disabled?: boolean }) {
  const cash = value.find((r) => r.method === 'cash') ?? null
  const byAmount = cash?.amount != null
  const setCash = (r: SplitRule | null) => onChange(r ? [r] : [])
  const walletText = !cash ? '100%' : byAmount ? `الباقي بعد ${cash.amount ?? 0} ₪` : `${Math.max(0, 100 - (cash.percent ?? 0))}%`
  return (
    <div className="pay-split2">
      <div className="pay-m" data-m="wallet">
        <span className="pay-m-ico"><Smartphone size={18} /></span>
        <span className="pay-m-t"><b>محفظة</b><small>الطريقة الافتراضية</small></span>
        <b className="pay-m-v num">{walletText}</b>
      </div>
      {cash ? (
        <div className="pay-m" data-m="cash">
          <span className="pay-m-ico"><Banknote size={18} /></span>
          <span className="pay-m-t"><b>كاش</b><small>{byAmount ? 'مبلغ ثابت لكل موظف' : 'نسبة من الصافي'}</small></span>
          <span className="pay-m-in">
            <input className="input num" inputMode="decimal" disabled={disabled} value={(byAmount ? cash.amount : cash.percent) ?? ''} aria-label={byAmount ? 'مبلغ الكاش' : 'نسبة الكاش'}
              onChange={(e) => { const v = e.target.value.replace(/[^0-9.]/g, ''); const n = v === '' ? 0 : Number(v); setCash(byAmount ? { method: 'cash', amount: n, percent: null } : { method: 'cash', percent: Math.min(100, n), amount: null }) }} />
            <span className="pay-m-mode" role="radiogroup" aria-label="نسبة أو مبلغ">
              <button type="button" role="radio" aria-checked={!byAmount} disabled={disabled} onClick={() => setCash({ method: 'cash', percent: 50, amount: null })}>%</button>
              <button type="button" role="radio" aria-checked={byAmount} disabled={disabled} onClick={() => setCash({ method: 'cash', amount: 100, percent: null })}>₪</button>
            </span>
            <button type="button" className="icon-btn" disabled={disabled} aria-label="إزالة الكاش" onClick={() => setCash(null)}><X size={16} /></button>
          </span>
        </div>
      ) : (
        <button type="button" className="pay-m pay-m-add" disabled={disabled} onClick={() => setCash({ method: 'cash', percent: 50, amount: null })}>
          <span className="pay-m-ico"><Plus size={18} /></span>
          <span className="pay-m-t"><b>إضافة كاش</b><small>جزء من الصافي يُصرف نقداً</small></span>
        </button>
      )}
    </div>
  )
}

export const cleanSplit = (v: SplitRule[]) => v.filter((r) => r.method === 'cash' && ((r.percent ?? 0) > 0 || (r.amount ?? 0) > 0))
  .map((r) => (r.amount != null ? { method: 'cash' as const, amount: r.amount, percent: null } : { method: 'cash' as const, percent: r.percent ?? 0, amount: null }))
