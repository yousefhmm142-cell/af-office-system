import type { Hue } from '../../ui/nx'

/** Day statuses as the server sends them (home calendar, monthly matrix, my attendance). */
export const DAY_STATUS: Record<string, { label: string; short: string; hue: Hue }> = {
  present: { label: 'حضور', short: 'ح', hue: 'mint' },
  late: { label: 'تأخير', short: 'ت', hue: 'amber' },
  missing: { label: 'بصمة ناقصة', short: 'ن', hue: 'violet' },
  absent: { label: 'غياب', short: 'غ', hue: 'rose' },
  leave: { label: 'إجازة', short: 'ج', hue: 'sky' },
  leave_pending: { label: 'إجازة بانتظار القرار', short: 'ج؟', hue: 'sky' },
  permission: { label: 'إذن', short: 'إ', hue: 'sky' },
  holiday: { label: 'عطلة رسمية', short: 'ع', hue: 'slate' },
  off: { label: 'راحة', short: '·', hue: 'slate' },
  future: { label: 'لم يأتِ بعد', short: '', hue: 'slate' },
  scheduled: { label: 'لم يأتِ بعد', short: '', hue: 'slate' },
  left: { label: 'انصرف', short: 'ح', hue: 'mint' },
  not_yet: { label: 'لم يصل بعد', short: '', hue: 'slate' },
}
export const dayStatus = (s: string | null | undefined) => DAY_STATUS[s ?? ''] ?? { label: s ?? '—', short: '', hue: 'slate' as Hue }

/** Request statuses (leaves and other requests). */
export const REQUEST_STATUS: Record<string, { label: string; hue: Hue }> = {
  pending: { label: 'قيد المراجعة', hue: 'amber' },
  escalated: { label: 'مرفوع للإدارة', hue: 'amber' },
  approved: { label: 'معتمد', hue: 'mint' },
  rejected: { label: 'مرفوض', hue: 'rose' },
  cancelled: { label: 'ملغى', hue: 'slate' },
}
export const requestStatus = (s: string) => REQUEST_STATUS[s] ?? { label: s, hue: 'slate' as Hue }

export const PUNCH_SOURCE: Record<string, string> = { app: 'من التطبيق', qr: 'رمز QR', manual: 'إدخال يدوي', offline: 'دون إنترنت' }

const dayFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn-ca-gregory', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const shortFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn-ca-gregory', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const monthFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn-ca-gregory', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const timeFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Gaza' })
const stampFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn-ca-gregory', { day: 'numeric', month: 'short', timeZone: 'Asia/Gaza' })

export const longDay = (iso: string) => dayFmt.format(new Date(`${iso.slice(0, 10)}T12:00:00Z`))
export const shortDay = (iso: string) => shortFmt.format(new Date(`${iso.slice(0, 10)}T12:00:00Z`))
export const monthTitle = (ym: string) => monthFmt.format(new Date(`${ym.slice(0, 7)}-15T12:00:00Z`))
/** A timestamp as "8 ديسمبر · 7:32 ص" in Gaza time. */
export function when(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  const [h, m] = timeFmt.format(d).split(':').map(Number) as [number, number]
  return `${stampFmt.format(d)} · ${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'ص' : 'م'}`
}
export const minutes = (n: number | null | undefined) => {
  const v = Math.max(0, Math.round(n ?? 0))
  if (!v) return '0'
  return v < 60 ? `${v} د` : `${Math.floor(v / 60)} س${v % 60 ? ` ${v % 60} د` : ''}`
}
export const money = (n: number | null | undefined) => n == null ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n)
