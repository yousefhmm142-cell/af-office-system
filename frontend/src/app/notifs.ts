import { useCallback, useEffect, useState } from 'react'
import { api } from '../api/client'

export type Notif = { id: number; kind: string; title: string; body: string | null; link: string | null; level: 'normal' | 'important'; read_at: string | null; created_at: string }
export type NotifPage = { data: Notif[]; meta: { current_page: number; last_page: number; total: number }; unread: number; important_unread: number }
type Counts = { unread: number; important_unread: number }

/** Reading or marking: tell every bell and page to count again. */
const CHANGED = 'af:notifs'
export const notifsChanged = () => window.dispatchEvent(new Event(CHANGED))

/** The unread count: every 45 seconds, when the tab comes back, and after any change. */
export function useNotifCount(enabled = true): Counts {
  const [counts, setCounts] = useState<Counts>({ unread: 0, important_unread: 0 })
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const load = () => api<Counts>('/notifications/count').then((c) => { if (alive) setCounts(c) }).catch(() => undefined)
    void load()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 45_000)
    const onVisible = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener(CHANGED, load)
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener(CHANGED, load) }
  }, [enabled])
  return counts
}

/** The latest notifications (for the bell's list), loaded when opened. */
export function useLatestNotifs(open: boolean) {
  const [rows, setRows] = useState<Notif[] | null>(null)
  const load = useCallback(() => api<NotifPage>('/notifications?page=1').then((p) => setRows(p.data.slice(0, 8))).catch(() => setRows([])), [])
  useEffect(() => { if (open) void load() }, [open, load])
  return [rows, setRows, load] as const
}

export const markRead = (id: number) => api<Counts>(`/notifications/${id}/read`, { method: 'POST' }).finally(notifsChanged)
export const markAllRead = () => api<Counts>('/notifications/read-all', { method: 'POST' }).finally(notifsChanged)
