import { AlertTriangle, Bell, CheckCheck, Inbox, Info } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../api/client'
import { markAllRead, markRead, notifsChanged, type Notif, type NotifPage } from '../app/notifs'
import { useDocumentTitle } from '../lib/useDocumentTitle'
import { ErrorBanner } from '../ui/Field'
import { NxEmpty } from '../ui/nx'
import { Button } from '../ui/primitives'
import { when } from './self/lib'

/** «الإشعارات»: everything sent to me, newest first, the important ones marked, with a filter for the unread. */
export function NotificationsPage() {
  useDocumentTitle('الإشعارات')
  const navigate = useNavigate()
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [rows, setRows] = useState<Notif[] | null>(null)
  const [page, setPage] = useState({ current: 1, last: 1, unread: 0 })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (p: number, append: boolean) => {
    setBusy(true); setError(null)
    try {
      const r = await api<NotifPage>(`/notifications?page=${p}${unreadOnly ? '&unread=1' : ''}`)
      setRows((old) => append && old ? [...old, ...r.data] : r.data)
      setPage({ current: r.meta.current_page, last: r.meta.last_page, unread: r.unread })
    } catch { setError('تعذّر تحميل الإشعارات.') } finally { setBusy(false) }
  }, [unreadOnly])
  useEffect(() => { setRows(null); void load(1, false) }, [load])

  function open(n: Notif) {
    if (!n.read_at) { setRows((r) => r?.map((x) => x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x) ?? null); setPage((p) => ({ ...p, unread: Math.max(0, p.unread - 1) })); void markRead(n.id) }
    if (n.link) navigate(n.link)
  }
  async function all() {
    await markAllRead()
    notifsChanged()
    void load(1, false)
  }

  return (
    <div className="nx nt-page">
      <header className="mx-head">
        <div><h1>الإشعارات</h1><p>{page.unread ? <><span className="num">{page.unread}</span> لم تُقرأ بعد.</> : 'لا إشعارات جديدة.'}</p></div>
        <div className="mx-tools">
          <button type="button" className="mx-problems" aria-pressed={unreadOnly} onClick={() => setUnreadOnly(!unreadOnly)}>غير المقروءة فقط</button>
          <Button icon={<CheckCheck size={16} />} disabled={page.unread === 0} onClick={() => void all()}>تعليم الكل كمقروء</Button>
        </div>
      </header>
      <ErrorBanner text={error} />
      {rows === null ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" style={{ blockSize: 240 }} />
        : rows.length === 0 ? <NxEmpty icon={<Bell size={24} />} title={unreadOnly ? 'كل شيء مقروء' : 'لا توجد إشعارات'} />
        : <ul className="nt-list">
          {rows.map((n) => <li key={n.id}>
            <button type="button" className="nt-item" data-unread={!n.read_at || undefined} data-important={n.level === 'important' || undefined} data-request={n.link?.startsWith('/requests?open=') || undefined} onClick={() => open(n)}>
              <span className="nt-ico">{n.link?.startsWith('/requests?open=') ? <Inbox size={18} aria-hidden="true" /> : n.level === 'important' ? <AlertTriangle size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}</span>
              <span className="nt-main"><b>{n.title}</b>{n.body && <small>{n.body}</small>}<small className="nt-when">{when(n.created_at)}</small></span>
              {n.link?.startsWith('/requests?open=') ? <span className="nx-chip" data-hue="rose"><Inbox size={13} aria-hidden="true" /> طلب وارد · معاينة</span>
                : n.level === 'important' && <span className="nx-chip" data-hue="rose">مهم</span>}
              {!n.read_at && <i className="nt-dot" aria-label="غير مقروء" />}
            </button>
          </li>)}
        </ul>}
      {page.current < page.last && <div className="nt-more"><Button busy={busy} onClick={() => void load(page.current + 1, true)}>عرض المزيد</Button></div>}
    </div>
  )
}
