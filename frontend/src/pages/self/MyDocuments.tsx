import { Download, FileText, Mail, Save } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { api, ApiError, openFile } from '../../api/client'
import { useDocumentTitle } from '../../lib/useDocumentTitle'
import { useLoad } from '../../lib/useLoad'
import { ErrorBanner, Field } from '../../ui/Field'
import { NxCard, NxEmpty } from '../../ui/nx'
import { Button } from '../../ui/primitives'
import { useToast } from '../../ui/Toast'
import { shortDay } from './lib'

type Doc = { id: number; type: string | null; name: string; mime: string | null; size: number | null; created_at: string; url: string }
const size = (n: number | null) => n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} ك.ب` : `${(n / 1024 / 1024).toFixed(1)} م.ب`

/** «مستنداتي»: the files kept in my record to download, and the only details I may change myself: email and phone. */
export function MyDocuments() {
  useDocumentTitle('مستنداتي')
  const docs = useLoad<{ documents: Doc[] }>('/me/documents')
  const toast = useToast()

  function download(d: Doc) {
    if (/^https?:/.test(d.url)) window.open(d.url, '_blank', 'noopener')
    else void openFile(d.url.replace(/^\/api(?=\/)/, '')).catch(() => toast('تعذّر فتح الملف.', 'danger'))
  }

  return (
    <div className="nx mdoc">
      <header className="rq-head"><h1>مستنداتي</h1><p>العقود والمرفقات المحفوظة في ملفك، وبيانات التواصل.</p></header>
      <div className="mdoc-grid">
        <NxCard title="المستندات" icon={<FileText size={17} />}>
          <ErrorBanner text={docs.error} />
          {!docs.data ? <div className="eh-skel" role="status" aria-label="جارٍ التحميل" />
            : docs.data.documents.length === 0 ? <NxEmpty icon={<FileText size={22} />} title="لا توجد مستندات في ملفك بعد" text="تضيفها شؤون الموظفين، وتظهر هنا للتنزيل." />
            : <ul className="mdoc-list">{docs.data.documents.map((d) => <li key={d.id}>
              <span className="mdoc-ico"><FileText size={18} aria-hidden="true" /></span>
              <span className="mdoc-main"><b>{d.name}</b><small>{[d.type, shortDay(d.created_at), size(d.size)].filter(Boolean).join(' · ')}</small></span>
              <Button icon={<Download size={16} />} onClick={() => download(d)}>تنزيل</Button>
            </li>)}</ul>}
        </NxCard>
        <ContactCard />
      </div>
    </div>
  )
}

function ContactCard() {
  const me = useLoad<{ user?: { email: string | null; phone: string | null }; email?: string | null; phone?: string | null }>('/me')
  const current = me.data?.user ?? me.data
  const toast = useToast()
  const [form, setForm] = useState<{ email: string; phone: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const value = form ?? { email: current?.email ?? '', phone: current?.phone ?? '' }

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setFields({}); setError(null)
    try {
      const saved = await api<{ email: string | null; phone: string | null }>('/me/contact', { method: 'PATCH', body: { email: value.email.trim() || null, phone: value.phone.trim() || null } })
      setForm({ email: saved.email ?? '', phone: saved.phone ?? '' })
      toast('حُفظت بيانات التواصل')
    } catch (ex) {
      if (ex instanceof ApiError) { setFields(ex.fields); if (!Object.keys(ex.fields).length) setError(ex.message) } else setError('تعذّر الحفظ.')
    } finally { setBusy(false) }
  }

  return (
    <NxCard title="بيانات التواصل" icon={<Mail size={17} />}>
      <p className="eh-muted">هذان الحقلان فقط تعدّلهما بنفسك؛ باقي بياناتك تعدّلها شؤون الموظفين.</p>
      <form className="form-grid" onSubmit={save}>
        <Field label="البريد الإلكتروني" error={fields.email}>{(id) => <input id={id} className="input" type="email" dir="ltr" autoComplete="email" value={value.email} onChange={(e) => setForm({ ...value, email: e.target.value })} />}</Field>
        <Field label="رقم الجوال" error={fields.phone}>{(id) => <input id={id} className="input num" type="tel" dir="ltr" inputMode="tel" autoComplete="tel" value={value.phone} onChange={(e) => setForm({ ...value, phone: e.target.value })} />}</Field>
        <ErrorBanner text={error} />
        <Button type="submit" variant="primary" icon={<Save size={16} />} busy={busy} disabled={!me.data}>حفظ</Button>
      </form>
    </NxCard>
  )
}
