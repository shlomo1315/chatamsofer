'use client'
import { useState } from 'react'

export type YiddishView = { yiddish: string; at: string; stale: boolean }

// יידיש לנוסח אחד: תרגום (אפשר לתקן), יצירת הקול, האזנה וחזרה לעברית.
// עד "יצירת הקול" הקו ממשיך עם הנוסח הקודם.
export default function YiddishRow({ source, msgKey, label, saved, hebrewDirty, onChange }: {
  source: string; msgKey: string; label: string; saved?: YiddishView; hebrewDirty: boolean
  onChange: (v: YiddishView | null) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState<'' | 'translate' | 'voice' | 'revert'>('')
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [listen, setListen] = useState(false)
  const text = draft ?? saved?.yiddish ?? ''
  const shown = draft !== null || !!saved
  const pending = !!saved && draft !== null && draft.trim() !== saved.yiddish
  const blocked = hebrewDirty ? 'שמרו קודם את הנוסח בעברית' : undefined

  async function call(kind: 'translate' | 'voice' | 'revert') {
    setBusy(kind); setNote(null); setListen(false)
    try {
      if (kind === 'revert') {
        const r = await fetch(`/api/admin/phone/yiddish?source=${source}&key=${encodeURIComponent(msgKey)}`, { method: 'DELETE' })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) return setNote({ ok: false, text: j.error ?? 'שגיאה' })
        setDraft(saved?.yiddish ?? draft); onChange(null)
        return setNote({ ok: true, text: 'הקו חזר לעברית' })
      }
      const r = await fetch(`/api/admin/phone/yiddish/${kind}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(kind === 'translate' ? { source, key: msgKey } : { source, key: msgKey, yiddish: text }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) return setNote({ ok: false, text: j.error ?? (kind === 'translate' ? 'התרגום לא הצליח' : 'יצירת הקול לא הצליחה') })
      if (kind === 'translate') return setDraft(j.yiddish ?? '')
      setDraft(null); onChange(j.entry)
      setNote({ ok: true, text: j.uploading ? 'הקול נשמר. עולה למרכזייה, ובינתיים הקו מקריא עברית.' : 'הקול נשמר. יעלה למרכזייה בשיחה הבאה.' })
    } catch {
      setNote({ ok: false, text: 'אין חיבור לשרת. נסו שוב.' })
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="msg-f" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
      {shown && (
        <textarea value={text} dir="rtl" onChange={(e) => setDraft(e.target.value)} aria-label={`${label} ביידיש`} placeholder="הנוסח ביידיש" />
      )}
      <div className="msg-f" style={{ marginTop: 0 }}>
        <button className="btn sm" disabled={!!busy || !!blocked} title={blocked} onClick={() => call('translate')}>
          {busy === 'translate' ? 'מתרגם…' : 'תרגום ליידיש'}
        </button>
        {shown && (
          <button className="btn sm pri" disabled={!!busy || !!blocked || !text.trim() || (!!saved && !pending && !saved.stale)} title={blocked} onClick={() => call('voice')}>
            {busy === 'voice' ? 'יוצר קול…' : 'יצירת הקול'}
          </button>
        )}
        {saved && <button className="btn sm" disabled={!!busy} onClick={() => setListen(!listen)}>האזנה</button>}
        {saved && <button className="btn sm ghost" disabled={!!busy} onClick={() => call('revert')}>{busy === 'revert' ? 'מחזיר…' : 'חזרה לעברית'}</button>}
        {saved && !saved.stale && !pending && <span className="chip ok">ביידיש</span>}
        {saved?.stale && <span className="chip warn">הנוסח בעברית השתנה — הקו מקריא עברית עד יצירת הקול מחדש</span>}
        {pending && <span className="chip mute">שינוי שעוד לא נוצר לו קול</span>}
        {busy === 'voice' && <span className="chip mute">בפעם הראשונה זה יכול לקחת כמה דקות</span>}
        {note && <span className={`chip ${note.ok ? 'ok' : 'bad'}`}>{note.text}</span>}
      </div>
      {listen && saved && (
        <audio controls autoPlay style={{ width: '100%' }} src={`/api/admin/phone/yiddish/listen?source=${source}&key=${encodeURIComponent(msgKey)}&v=${encodeURIComponent(saved.at)}`} />
      )}
    </div>
  )
}
