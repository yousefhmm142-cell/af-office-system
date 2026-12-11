import { Palmtree, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, ApiError } from '../../api/client'
import { useLoad } from '../../lib/useLoad'
import { ErrorBanner } from '../../ui/Field'
import { NxCard } from '../../ui/nx'
import { Button } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'

type Balance = { type_id: number; code: string; name: string; deducts_balance: boolean; entitled: number | null; carried: number; used: number; available: number | null }
type Reply = { user_id: number; year: string | number; balances: Balance[]; can_edit: boolean }

/** A person's leave balance for each type in a year: the entitlement and what was carried over, editable by those who decide leaves. */
export function LeaveBalances({ userId }: { userId: number }) {
  const toast = useToast()
  const [year, setYear] = useState(String(new Date().getFullYear()))
  const { data, error, loading, reload } = useLoad<Reply>(`/leave-balances?user_id=${userId}&year=${year}`)
  const [draft, setDraft] = useState<Record<number, { entitled: string; carried: string }>>({})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setDraft({}) }, [data])

  const rows = (data?.balances ?? []).filter((b) => b.deducts_balance)
  const dirty = Object.keys(draft).length > 0
  const val = (b: Balance, k: 'entitled' | 'carried') => draft[b.type_id]?.[k] ?? (b[k] == null ? '' : String(b[k]))
  const set = (b: Balance, k: 'entitled' | 'carried', v: string) => setDraft((d) => ({ ...d, [b.type_id]: { entitled: val(b, 'entitled'), carried: val(b, 'carried'), [k]: v } }))

  async function save() {
    setBusy(true); setErr(null)
    try {
      await api(`/employees/${userId}/leave-balances`, { method: 'PUT', body: { year: Number(year), balances: rows.filter((b) => draft[b.type_id]).map((b) => ({
        type_id: b.type_id, entitled: draft[b.type_id]!.entitled === '' ? null : Number(draft[b.type_id]!.entitled), carried: Number(draft[b.type_id]!.carried || 0) })) } })
      toast('حُفظت الأرصدة')
      await reload()
    } catch (e) {
      setErr(e instanceof ApiError ? Object.values(e.fields)[0] ?? e.message : 'تعذّر الحفظ.')
    } finally { setBusy(false) }
  }

  return (
    <NxCard title="أرصدة الإجازات" icon={<Palmtree size={17} />} action={
      <input className="input num lb-year" type="number" min={2000} max={2100} value={year} onChange={(e) => setYear(e.target.value)} aria-label="السنة" />}>
      <ErrorBanner text={error ?? err} />
      {loading && !data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" />
        : <table className="lb-table">
          <thead><tr><th scope="col">النوع</th><th scope="col">الاستحقاق</th><th scope="col">مرحّل</th><th scope="col">المستخدم</th><th scope="col">المتاح</th></tr></thead>
          <tbody>{rows.map((b) => <tr key={b.type_id}>
            <th scope="row">{b.name}</th>
            <td>{data?.can_edit ? <input className="input num" type="number" min={0} max={366} value={val(b, 'entitled')} onChange={(e) => set(b, 'entitled', e.target.value)} aria-label={`استحقاق ${b.name}`} /> : <span className="num">{b.entitled ?? '—'}</span>}</td>
            <td>{data?.can_edit ? <input className="input num" type="number" min={0} max={366} value={val(b, 'carried')} onChange={(e) => set(b, 'carried', e.target.value)} aria-label={`المرحّل من ${b.name}`} /> : <span className="num">{b.carried}</span>}</td>
            <td className="num">{b.used}</td>
            <td className="num lb-avail">{b.available ?? '—'}</td>
          </tr>)}</tbody>
        </table>}
      {rows.length === 0 && data && <p className="eh-muted">لا توجد أنواع إجازات تخصم من الرصيد.</p>}
      {data?.can_edit && <div className="lb-foot"><Button variant="primary" icon={<Save size={16} />} busy={busy} disabled={!dirty} onClick={() => void save()}>حفظ الأرصدة</Button></div>}
    </NxCard>
  )
}
