import { Banknote, Building, Plus, Smartphone, X } from 'lucide-react'
import type { ReactNode } from 'react'

export type SplitRule = { method: 'cash' | 'bank' | 'wallet'; percent?: number | null; amount?: number | null }
export const METHODS: Array<[SplitRule['method'], string, ReactNode]> = [
  ['cash', 'نقدي (كاش)', <Banknote key="c" size={16} />],
  ['bank', 'تحويل بنكي', <Building key="b" size={16} />],
  ['wallet', 'محفظة إلكترونية', <Smartphone key="w" size={16} />],
]
export const methodLabel = (m: string) => METHODS.find(([k]) => k === m)?.[1] ?? m

/** How the money goes out: each row a method with a percent of the net or a fixed amount. What is left goes by the person's own method. */
export function SplitEditor({ value, onChange, disabled }: { value: SplitRule[]; onChange(v: SplitRule[]): void; disabled?: boolean }) {
  const set = (i: number, patch: Partial<SplitRule>) => onChange(value.map((r, n) => (n === i ? { ...r, ...patch } : r)))
  const pct = value.reduce((n, r) => n + (r.percent ?? 0), 0)
  return (
    <div className="pay-split">
      {value.map((r, i) => {
        const byAmount = r.amount != null
        return (
          <div key={i} className="pay-split-row">
            <div className="pay-split-methods" role="radiogroup" aria-label="طريقة الصرف">
              {METHODS.map(([k, label, icon]) => <button key={k} type="button" role="radio" aria-checked={r.method === k} disabled={disabled} onClick={() => set(i, { method: k })}>{icon}{label}</button>)}
            </div>
            <div className="pay-split-val">
              <div className="pay-split-mode" role="radiogroup" aria-label="نسبة أو مبلغ">
                <button type="button" role="radio" aria-checked={!byAmount} disabled={disabled} onClick={() => set(i, { percent: r.amount ?? r.percent ?? 0, amount: null })}>%</button>
                <button type="button" role="radio" aria-checked={byAmount} disabled={disabled} onClick={() => set(i, { amount: r.percent ?? r.amount ?? 0, percent: null })}>₪</button>
              </div>
              <input className="input num" inputMode="decimal" disabled={disabled} value={(byAmount ? r.amount : r.percent) ?? ''} aria-label={byAmount ? 'المبلغ' : 'النسبة'}
                onChange={(e) => { const v = e.target.value.replace(/[^0-9.]/g, ''); set(i, byAmount ? { amount: v === '' ? 0 : Number(v) } : { percent: v === '' ? 0 : Number(v) }) }} />
              <button type="button" className="icon-btn" disabled={disabled} aria-label="حذف" onClick={() => onChange(value.filter((_, n) => n !== i))}><X size={16} /></button>
            </div>
          </div>
        )
      })}
      {value.length < 3 && <button type="button" className="pay-split-add" disabled={disabled} onClick={() => onChange([...value, { method: METHODS.find(([k]) => !value.some((r) => r.method === k))?.[0] ?? 'cash', percent: value.length ? Math.max(0, 100 - pct) : 50, amount: null }])}><Plus size={15} /> إضافة طريقة صرف</button>}
      <p className="nxw-hint">{value.length ? <>المتبقي بعد هذه الطرق{pct > 0 && <> (<span className="num">{Math.max(0, 100 - pct)}%</span>)</>} يُصرف بطريقة كل موظف المسجّلة في ملفه.</> : 'بدون تقسيم: يُصرف راتب كل موظف كاملاً بطريقته المسجّلة في ملفه.'}</p>
      {pct > 100 && <p className="field-error">مجموع النسب أكثر من 100%.</p>}
    </div>
  )
}

export const cleanSplit = (v: SplitRule[]) => v.filter((r) => (r.percent ?? 0) > 0 || (r.amount ?? 0) > 0)
  .map((r) => (r.amount != null ? { method: r.method, amount: r.amount, percent: null } : { method: r.method, percent: r.percent ?? 0, amount: null }))
