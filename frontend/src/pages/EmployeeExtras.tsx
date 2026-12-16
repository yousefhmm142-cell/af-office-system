import { dtf } from '../lib/intl'
import { Briefcase, Camera, CheckCircle2, ClipboardList, ListChecks, ShieldCheck, Target, Trash2, Wallet } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, ApiError, fetchBlobUrl } from '../api/client'
import type { EmployeeFile as File_ } from '../api/types'
import { clock12 } from '../lib/format'
import { ErrorBanner, Field } from '../ui/Field'
import { NxAvatar, NxCard, NxEmpty, type Hue } from '../ui/nx'
import { Button } from '../ui/primitives'
import { useToast } from '../ui/Toast'

/** National ID: exactly nine digits. Returns the message to show, or null when fine (or still empty and optional). */
export function idError(v: string, required = false): string | null {
  const t = v.trim()
  if (!t) return required ? 'رقم الهوية مطلوب، وهو تسعة أرقام.' : null
  if (!/^[0-9]+$/.test(t)) return 'رقم الهوية أرقام فقط.'
  if (t.length < 9) return `رقم الهوية ناقص: أدخلت ${t.length} من 9 أرقام.`
  if (t.length > 9) return `رقم الهوية زائد: أدخلت ${t.length} أرقام والمطلوب 9.`
  return null
}
/** Keep only digits as the person types; Arabic-Indic digits are converted. */
export const onlyDigits = (v: string, max = 9) =>
  v.replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[^0-9]/g, '').slice(0, max)

/** The person's photo (or initials), with a camera button when it may be changed. */
export function ProfilePhoto({ file, size = 96, hue, onChange }: { file: File_; size?: number; hue?: Hue; onChange?(f: File_): void }) {
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const id = file.user.id

  useEffect(() => {
    let dead = false
    let made: string | null = null
    if (file.has_avatar) {
      void fetchBlobUrl(`/employees/${id}/avatar`).then((u) => { made = u; if (dead && u) URL.revokeObjectURL(u); else if (!dead) setUrl(u) })
    } else setUrl(null)
    return () => { dead = true; if (made) URL.revokeObjectURL(made) }
  }, [id, file.has_avatar, busy])

  async function pick(f: globalThis.File) {
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return toast('اختر صورة بصيغة JPG أو PNG أو WEBP.', 'danger')
    if (f.size > 4 * 1024 * 1024) return toast('الصورة كبيرة، الحد الأقصى ٤ ميغابايت.', 'danger')
    setBusy(true)
    try {
      const body = new FormData(); body.append('avatar', await shrinkPhoto(f))
      onChange?.(await api<File_>(`/employees/${id}/avatar`, { method: 'POST', body }))
      toast('حُدّثت الصورة الشخصية')
    } catch (e) { toast(e instanceof ApiError ? (Object.values(e.fields)[0] ?? e.message) : 'تعذّر رفع الصورة', 'danger') }
    finally { setBusy(false); if (input.current) input.current.value = '' }
  }
  async function remove() {
    setBusy(true)
    try { onChange?.(await api<File_>(`/employees/${id}/avatar`, { method: 'DELETE' })); toast('أُزيلت الصورة') }
    catch { toast('تعذّرت الإزالة', 'danger') } finally { setBusy(false) }
  }

  return (
    <div className="nx-photo" style={{ width: size, height: size }}>
      {url ? <img src={url} alt={file.user.name} className="nx-photo-img" style={{ width: size, height: size }} /> : <NxAvatar name={file.user.name} size={size} hue={hue} />}
      {onChange && <>
        <button type="button" className="nx-photo-btn" onClick={() => input.current?.click()} disabled={busy} aria-label="تغيير الصورة الشخصية" title="تغيير الصورة الشخصية"><Camera size={15} /></button>
        {file.has_avatar && <button type="button" className="nx-photo-del" onClick={() => void remove()} disabled={busy} aria-label="إزالة الصورة" title="إزالة الصورة"><Trash2 size={13} /></button>}
        <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f) }} />
      </>}
    </div>
  )
}

/** The wallet / bank form, open on the page itself. */
export function WalletInline({ file, onSaved }: { file: File_; onSaved(f: File_): void }) {
  const toast = useToast()
  const p = file.personal
  const start = { payment_method: p.payment_method ?? 'wallet', provider: p.provider ?? '', account_number: p.account_number ?? '', account_holder_name: p.account_holder_name ?? '', account_holder_national_id: p.account_holder_national_id ?? '', account_holder_phone: p.account_holder_phone ?? '' }
  const [form, setForm] = useState(start)
  const [busy, setBusy] = useState(false)
  const [server, setServer] = useState<Record<string, string>>({})
  const [touched, setTouched] = useState(false)
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }))
  const dirty = JSON.stringify(form) !== JSON.stringify(start)
  const bank = form.payment_method === 'bank'
  const errs: Record<string, string | null> = {
    account_holder_national_id: idError(form.account_holder_national_id),
    account_holder_phone: form.account_holder_phone && !/^05[0-9]{8}$/.test(form.account_holder_phone) ? 'الجوال عشرة أرقام ويبدأ بـ 05.' : null,
    account_number: form.account_number && form.account_number.length < 4 ? 'رقم الحساب قصير.' : null,
  }
  const bad = Object.values(errs).some(Boolean)
  const nul = (v: string) => (v.trim() === '' ? null : v.trim())

  async function save(e: FormEvent) {
    e.preventDefault(); setTouched(true)
    if (bad) return
    setBusy(true); setServer({})
    try {
      onSaved(await api<File_>(`/employees/${file.user.id}/personal`, { method: 'PATCH', body: {
        payment_method: form.payment_method, provider: nul(form.provider), account_number: nul(form.account_number),
        account_holder_name: nul(form.account_holder_name), account_holder_national_id: nul(form.account_holder_national_id), account_holder_phone: nul(form.account_holder_phone) } }))
      toast('حُفظت بيانات المحفظة')
    } catch (err) { if (err instanceof ApiError) { setServer(err.fields); if (!Object.keys(err.fields).length) toast(err.message, 'danger') } }
    finally { setBusy(false) }
  }
  const show = (k: string) => (touched || form[k as keyof typeof form]) ? (errs[k] ?? server[k]) : server[k]

  return (
    <NxCard title={bank ? 'الحساب البنكي' : 'بيانات المحفظة'} icon={<Wallet size={17} />} className="nx-wallet-inline">
      <form className="form-grid" onSubmit={save} noValidate>
        <p className="nx-muted">{p.account_number ? 'يمكنك تعديل بيانات الصرف وحفظها هنا مباشرة.' : 'أكمل بيانات المحفظة ليصلك الراتب. لم تُدخل بياناتك بعد.'}</p>
        <div className="field">
          <label>النوع</label>
          <div className="segmented" role="radiogroup" aria-label="النوع">
            <button type="button" role="radio" aria-checked={!bank} onClick={() => set('payment_method', 'wallet')}>محفظة</button>
            <button type="button" role="radio" aria-checked={bank} onClick={() => set('payment_method', 'bank')}>حساب بنك</button>
          </div>
        </div>
        <div className="af-row2">
          <Field label={bank ? 'اسم البنك' : 'اسم المحفظة'} error={server.provider}>{(id) => <input id={id} className="input" value={form.provider} onChange={(e) => set('provider', e.target.value)} placeholder={bank ? 'مثال: بنك فلسطين' : 'مثال: PalPay'} />}</Field>
          <Field label="رقم الحساب" error={show('account_number') ?? undefined}>{(id) => <input id={id} className="input num" dir="ltr" inputMode="numeric" value={form.account_number} onChange={(e) => set('account_number', onlyDigits(e.target.value, 40))} />}</Field>
        </div>
        <Field label="اسم صاحب الحساب" error={server.account_holder_name}>{(id) => <input id={id} className="input" value={form.account_holder_name} onChange={(e) => set('account_holder_name', e.target.value)} />}</Field>
        <div className="af-row2">
          <Field label="هوية صاحب الحساب (9 أرقام)" error={show('account_holder_national_id') ?? undefined}>{(id) => <input id={id} className="input num" dir="ltr" inputMode="numeric" maxLength={9} value={form.account_holder_national_id} onChange={(e) => set('account_holder_national_id', onlyDigits(e.target.value))} />}</Field>
          <Field label="جوال صاحب الحساب" error={show('account_holder_phone') ?? undefined}>{(id) => <input id={id} className="input num" dir="ltr" inputMode="tel" maxLength={10} placeholder="05xxxxxxxx" value={form.account_holder_phone} onChange={(e) => set('account_holder_phone', onlyDigits(e.target.value, 10))} />}</Field>
        </div>
        {touched && bad && <ErrorBanner text="صحّح الحقول المظللة قبل الحفظ." />}
        <div><Button type="submit" variant="primary" busy={busy} disabled={!dirty}>حفظ بيانات المحفظة</Button></div>
      </form>
    </NxCard>
  )
}

/** Role-based job description, the person's own part, and what the role may do. */
export function JobDescription({ file }: { file: File_ }) {
  const j = file.job_profile
  return (
    <div className="nx-split nx-split-even">
      <div className="nx-stack">
        <NxCard title="الوصف الوظيفي" icon={<Briefcase size={17} />}>
          <p className="nx-jd-role"><b>{j.title || j.role || '—'}</b>{j.title && j.role && <span className="nx-chip" data-hue="sky">{j.role}</span>}</p>
          <p>{j.summary}</p>
          {j.custom && <div className="nx-jd-custom"><small>وصف خاص بالموظف</small><p>{j.custom}</p></div>}
        </NxCard>
        <NxCard title="المهام" icon={<ListChecks size={17} />}>
          <ul className="nx-jd-list">{j.duties.map((d) => <li key={d}><CheckCircle2 size={16} />{d}</li>)}</ul>
        </NxCard>
        <NxCard title="المسؤوليات" icon={<Target size={17} />}>
          <ul className="nx-jd-list">{j.responsibilities.map((d) => <li key={d}><CheckCircle2 size={16} />{d}</li>)}</ul>
        </NxCard>
      </div>
      <NxCard title="الصلاحيات المرتبطة" icon={<ShieldCheck size={17} />}>
        {j.permissions.length === 0 ? <NxEmpty icon={<ShieldCheck size={26} />} title="لا صلاحيات إضافية" text="يستخدم الصفحات الخاصة بحسابه فقط." /> : (
          <div className="nx-jd-perms">{j.permissions.map((g) => <section key={g.group}>
            <h4>{g.group}</h4>
            <ul>{g.items.map((i) => <li key={i.label}><span>{i.label}</span>{i.scope && <small className="nx-chip" data-hue="mint">{i.scope}</small>}</li>)}</ul>
          </section>)}</div>
        )}
      </NxCard>
    </div>
  )
}

const TASK_STATUS: Record<string, [string, Hue]> = { new: ['جديدة', 'sky'], sent: ['مُرسلة', 'sky'], seen: ['اطّلع عليها', 'amber'], in_progress: ['قيد التنفيذ', 'amber'], done: ['منجزة', 'mint'], cancelled: ['ملغاة', 'rose'] }

/** Every field task the person worked, newest first, so managers see it without asking. */
export function TaskLogCard({ file }: { file: File_ }) {
  const t = file.tasks
  const when = (iso: string | null) => iso ? dtf('en-GB', { day: 'numeric', month: 'numeric' }).format(new Date(iso)) + ' ' + clock12(new Date(iso).toTimeString().slice(0, 5)) : '—'
  return (
    <NxCard title="سجل المهام" icon={<ClipboardList size={17} />} className="nx-tasklog">
      <div className="nx-tasklog-sum">
        <span><b className="num">{t.total}</b><small>الكل</small></span>
        <span><b className="num">{t.done}</b><small>منجزة</small></span>
        <span><b className="num">{t.open}</b><small>مفتوحة</small></span>
        <span><b className="num">{t.cancelled}</b><small>ملغاة</small></span>
      </div>
      {t.recent.length === 0 ? <NxEmpty icon={<ClipboardList size={26} />} title="لا مهام بعد" text="تظهر هنا كل مهمة تُسند إليه أو ينجزها، تلقائياً." /> : (
        <ul className="nx-tasklog-list">{t.recent.map((r) => {
          const [label, hue] = TASK_STATUS[r.status] ?? [r.status, 'sky' as Hue]
          return <li key={r.id}>
            <span className="num nx-tasklog-no">#{r.number}</span>
            <span className="nx-tasklog-t"><b>{r.type ?? 'مهمة'}</b><small>{[r.zone, r.minutes != null ? `${r.minutes} دقيقة` : null].filter(Boolean).join(' · ') || '—'}</small></span>
            <span className="nx-chip" data-hue={hue}>{label}</span>
            <small className="num nx-muted">{when(r.at)}</small>
          </li>
        })}</ul>
      )}
    </NxCard>
  )
}

/**
 * A phone photo can be several megabytes while it is shown at most a few hundred pixels wide:
 * it is reduced to 512 pixels on its longer side before upload, so the file opens fast on weak connections.
 * If the browser cannot do it, the original is sent as before.
 */
async function shrinkPhoto(f: globalThis.File, max = 512): Promise<Blob | globalThis.File> {
  try {
    const url = URL.createObjectURL(f)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
      if (scale === 1 && f.size <= 300 * 1024) return f
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(img.naturalWidth * scale)
      canvas.height = Math.round(img.naturalHeight * scale)
      const ctx = canvas.getContext('2d')
      if (!ctx) return f
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const type = f.type === 'image/png' ? 'image/png' : 'image/jpeg'
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.86))
      return blob && blob.size < f.size ? new globalThis.File([blob], f.name.replace(/\.[^.]+$/, type === 'image/png' ? '.png' : '.jpg'), { type }) : f
    } finally { URL.revokeObjectURL(url) }
  } catch { return f }
}
