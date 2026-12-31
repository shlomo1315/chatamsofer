'use client'
import { useEffect, useState } from 'react'

type Status = { configured: boolean; from: 'env' | 'settings' | null; url: string | null }

// חיבור לשירות היידיש (כתובת + סוד). נבדק מול השירות לפני שמירה; הסוד לא מוצג שוב.
export default function YiddishConfig() {
  const [st, setSt] = useState<Status | null>(null)
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/admin/phone/yiddish/config').then((r) => r.json()).then((j) => { if (alive && j && !j.error) setSt(j) }).catch(() => {})
    return () => { alive = false }
  }, [])

  async function save() {
    setBusy(true); setNote(null)
    try {
      const r = await fetch('/api/admin/phone/yiddish/config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, secret }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) return setNote({ ok: false, text: j.error ?? 'שגיאה' })
      setSecret(''); setOpen(false)
      setSt({ configured: true, from: 'settings', url: url.trim().replace(/\/$/, '') })
      setNote({ ok: true, text: 'שירות היידיש מחובר' })
    } catch {
      setNote({ ok: false, text: 'אין חיבור לשרת. נסו שוב.' })
    } finally {
      setBusy(false)
    }
  }

  if (!st) return null
  return (
    <div className="msg-f" style={{ marginTop: 12 }}>
      {st.configured
        ? <span className="chip ok">שירות היידיש מחובר</span>
        : <span className="chip warn">שירות היידיש לא מחובר</span>}
      {st.from !== 'env' && <button className="btn sm ghost" onClick={() => setOpen(!open)}>{st.configured ? 'שינוי חיבור' : 'חיבור לשירות היידיש'}</button>}
      {note && <span className={`chip ${note.ok ? 'ok' : 'bad'}`}>{note.text}</span>}
      {open && (
        <div className="msg-f" style={{ width: '100%' }}>
          <input className="btn sm" style={{ flex: '1 1 220px', minWidth: 0 }} dir="ltr" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="כתובת שירות היידיש" />
          <input className="btn sm" style={{ flex: '1 1 220px', minWidth: 0 }} dir="ltr" type="password" autoComplete="off" placeholder="סוד" value={secret} onChange={(e) => setSecret(e.target.value)} aria-label="הסוד של שירות היידיש" />
          <button className="btn sm pri" disabled={busy || !url.trim() || !secret.trim()} onClick={save}>{busy ? 'בודק…' : 'שמירה'}</button>
        </div>
      )}
    </div>
  )
}
