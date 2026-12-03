import { useEffect } from 'react'
import { Link } from 'react-router'
import { Activity } from 'lucide-react'
import { NxCard } from '../ui/nx'
import { useLoad } from '../lib/useLoad'
import { ACTIONS } from './Audit'

interface Event { id: number; name: string; user_id: number; at: string; action: string; kind: string; number?: number }
const task: Record<string, string> = { created: 'أنشأ المهمة', sent_app: 'أرسل المهمة', sent_whatsapp: 'أرسل المهمة عبر واتساب', seen: 'فتح المهمة', started: 'بدأ المهمة', completed: 'أنجز المهمة', cancelled: 'ألغى المهمة', reassigned: 'غيّر فني المهمة', edited: 'عدّل المهمة' }
const date = new Intl.DateTimeFormat('ar-PS', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Gaza' })
function description(event: Event) {
  if (event.kind === 'assigned') {
    const states: Record<string, string> = { created: 'أُنشئت', sent_app: 'أُرسلت', sent_whatsapp: 'أُرسلت عبر واتساب', seen: 'فُتحت', started: 'بدأ تنفيذها', completed: 'اكتملت', cancelled: 'أُلغيت', reassigned: 'تغيّر إسنادها' }
    return `المهمة المسندة رقم ${event.number} · ${states[event.action] ?? 'حُدّثت'}`
  }
  if (event.kind === 'task') return `${task[event.action] ?? 'حدّث المهمة'} رقم ${event.number}`
  if (event.kind === 'punch') return event.action === 'in' ? 'سجّل الحضور' : 'سجّل الانصراف'
  if (event.kind === 'message') return 'أرسل مراسلة'
  return ACTIONS[event.action] ?? 'حدّث سجلاً في النظام'
}
export function StaffActivity({ employee, branch }: { employee?: number; branch?: string }) {
  const query = employee ? '?employee=' + employee : branch ? '?branch=' + branch : ''
  const { data, error, reload } = useLoad<{ events: Event[]; people: {id: number; name: string; completed: number; open: number}[] }>('/staff-activity' + query)
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void reload() }
    const timer = window.setInterval(refresh, 15000)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [reload])
  return <NxCard title={employee ? 'سجل النشاط' : 'متابعة أداء الموظفين والفنيين'} icon={<Activity size={18} />}>
    {!!data?.people.length && <details className="nx-details" open={employee ? true : undefined}><summary>إنجاز المهام اليوم · {data.people.reduce((n, p) => n + Number(p.completed), 0)} إسناد مكتمل</summary>
      <ul className="nx-timeline">{data.people.map(p => <li key={p.id}><b>{employee ? p.name : <Link to={`/employees/${p.id}?tab=performance`}>{p.name}</Link>}</b><small>{p.completed} مكتمل اليوم · {p.open} مفتوح</small></li>)}</ul>
    </details>}
    {error && <p role="alert">{error}</p>}
    {data?.events.length ? <div className="nx-activity-scroll" tabIndex={0} aria-label="آخر الحركات"><ol className="nx-timeline">{data.events.map(e =>
      <li key={e.kind + e.id + '-' + e.user_id}><b>{!employee && <><Link to={`/employees/${e.user_id}?tab=performance`}>{e.name}</Link> · </>}{description(e)}</b><small>{date.format(new Date(e.at))}</small></li>
    )}</ol></div> : !error && <p>{data ? 'لم يُسجّل نشاط بعد.' : 'جارٍ تحميل النشاط…'}</p>}
  </NxCard>
}
