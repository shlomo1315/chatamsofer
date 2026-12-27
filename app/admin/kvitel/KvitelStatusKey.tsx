'use client'

import { useState } from 'react'
import { modalBtn } from '@/components/admin/system/RecordModal'

// מפתח לדוח הקליטה (/api/status/kvitel-mail): מספרים בלבד, בלי שמות. מוצג פעם אחת. מנהל בלבד.
export default function KvitelStatusKey() {
  const [busy, setBusy] = useState(false)
  const [key, setKey] = useState('')
  const [msg, setMsg] = useState('')

  async function call(method: 'POST' | 'DELETE') {
    const q = method === 'POST' ? 'ליצור מפתח חדש? מפתח קודם יפסיק לעבוד.' : 'לבטל את המפתח הקיים?'
    if (!window.confirm(q)) return
    setBusy(true); setMsg(''); setKey('')
    try {
      const res = await fetch('/api/admin/kvitel/status-key', { method })
      const b = await res.json().catch(() => ({})) as { key?: string; error?: string }
      if (!res.ok) setMsg(b.error || 'הפעולה נכשלה')
      else if (b.key) setKey(b.key)
      else setMsg('המפתח בוטל')
    } catch { setMsg('הפעולה נכשלה') } finally { setBusy(false) }
  }

  return (
    <details className="rounded-xl border border-line bg-white px-4 py-3 text-sm">
      <summary className="cursor-pointer text-ink-faint">מפתח לבדיקת קליטה מרחוק</summary>
      <div className="mt-3 space-y-3">
        <p className="text-ink-faint">המפתח פותח דוח מספרים בלבד: כמה מיילים הגיעו, נקלטו וחסרים. בלי שמות ובלי תוכן.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void call('POST')} className={modalBtn.primary}>יצירת מפתח</button>
          <button type="button" disabled={busy} onClick={() => void call('DELETE')} className="rounded-lg border border-line px-3 py-2">ביטול המפתח</button>
        </div>
        {key && (
          <div>
            <p className="mb-1">מעתיקים עכשיו. המפתח לא יוצג שוב:</p>
            <code dir="ltr" className="block select-all break-all rounded-lg bg-slate-50 px-3 py-2">{key}</code>
          </div>
        )}
        {msg && <p role="status">{msg}</p>}
      </div>
    </details>
  )
}
