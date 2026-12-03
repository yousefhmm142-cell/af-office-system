import { useEffect, useState } from 'react'
import { api, getToken, ApiError } from '../api/client'
import { config } from '../config'
import { NxAvatar } from '../ui/nx'
import { useToast } from '../ui/Toast'

export function ProfilePhoto({ id, name, version, edit, saved }: { id: number; name: string; version: string | null; edit: boolean; saved(version: string): void }) {
  const [image, setImage] = useState('')
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  useEffect(() => {
    setImage('')
    if (!version) return
    const controller = new AbortController()
    let url = ''
    fetch(config.apiBase + '/employees/' + id + '/avatar', { headers: { Authorization: 'Bearer ' + getToken() }, signal: controller.signal })
      .then(r => { if (!r.ok) throw Error(); return r.blob() }).then(blob => {
        if (!controller.signal.aborted) { url = URL.createObjectURL(blob); setImage(url) }
      }).catch(() => {})
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [id, version])
  async function upload(file: File) {
    const body = new FormData()
    body.append('avatar', file)
    setBusy(true)
    try { const res = await api<{ version: string }>(`/employees/${id}/avatar`, { method: 'POST', body }); saved(res.version); toast('حُفظت الصورة') }
    catch (e) { toast(e instanceof ApiError ? e.fields.avatar ?? e.message : 'تعذّر رفع الصورة', 'danger') }
    finally { setBusy(false) }
  }
  return <div className="nx-profile-photo">{image ? <img src={image} width="88" height="88" alt={name} /> : <NxAvatar name={name} size={88} hue="rose" />}
    {edit && <label className="nx-edit">{busy ? 'جارٍ الرفع…' : version ? 'تغيير الصورة' : 'رفع صورة'}
      <input type="file" aria-label="الصورة الشخصية" disabled={busy} accept="image/jpeg,image/png,image/webp" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void upload(file) }} />
    </label>}</div>
}
