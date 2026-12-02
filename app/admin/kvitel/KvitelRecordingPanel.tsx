'use client'
import { useEffect, useRef, useState } from 'react'
import { Check, RefreshCw, Save } from 'lucide-react'
import { MAX_TRANSCRIPT, transcriptOf } from '@/lib/kvitelView'
import type { KvitelLineInput } from '@/lib/kvitel'
import { useRecordingSrc } from './useRecordingSrc'

// שורה מורחבת לבקשה עם הקלטה (טלפון או צרופת מייל): השמעת ההקלטה המקורית ותמלול ב-ElevenLabs.
// כשאין עדיין תמלול, התמלול מתחיל מעצמו עם הפתיחה. הטקסט ניתן לעריכה תמיד; "אישור" מעדכן את שמות הבקשה
// לפי הטקסט שנערך ומעביר אותה מ"לבדיקה" ל"טרם נשלח".
// ההקלטה ניתנת להשמעה ולתמלול רק כשהיא שמורה במערכת; הקלטה שנשמרה כ-technoline:<נתיב> עדיין לא.

export default function KvitelRecordingPanel({ requestId, recordingUrl, channel, rawText, needsReview, editable, onSaved }: {
  requestId: string; recordingUrl: string; channel: string; rawText: string | null; needsReview: boolean
  editable: boolean; onSaved: (msg: string) => void
}) {
  const { src, playable, failed } = useRecordingSrc(recordingUrl)
  const saved = transcriptOf(rawText, channel)
  const [text, setText] = useState(saved)
  const [names, setNames] = useState<KvitelLineInput[] | null>(null)
  const [busy, setBusy] = useState<'' | 'transcribe' | 'save'>('')
  const [error, setError] = useState('')
  const auto = useRef(false)

  async function transcribe() {
    setBusy('transcribe'); setError('')
    try {
      const res = await fetch('/api/admin/kvitel/transcript', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: requestId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'התמלול נכשל'); return }
      setText(data.text ?? '')
      setNames(Array.isArray(data.names) ? data.names : null)
    } catch {
      setError('התמלול נכשל')
    } finally {
      setBusy('')
    }
  }

  useEffect(() => {
    if (auto.current || saved || !playable || !editable) return
    auto.current = true
    void transcribe()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- תמלול אוטומטי פעם אחת בפתיחה
  }, [playable])

  async function save(approve: boolean) {
    setBusy('save'); setError('')
    try {
      const res = await fetch('/api/admin/kvitel/transcript', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: requestId, text, approve }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.error || 'השמירה נכשלה'); return }
      onSaved(approve ? `התמלול אושר${data.names ? ` ו-${data.names} שמות נקלטו לבקשה` : ''}` : 'התמלול נשמר')
    } catch {
      setError('השמירה נכשלה')
    } finally {
      setBusy('')
    }
  }

  const btn = 'flex h-9 items-center gap-1.5 rounded-[10px] px-3 text-[13px] font-semibold disabled:opacity-40'
  return (
    <div className="space-y-4 py-1">
      <div>
        <h3 className="mb-2 text-sm font-bold text-navy">ההקלטה המקורית</h3>
        {playable
          ? failed ? <p className="text-sm text-[#8A5A00]">טעינת ההקלטה נכשלה</p>
            : src ? <audio controls preload="metadata" src={src} className="w-full" aria-label="ההקלטה המקורית" />
            : <p className="text-sm text-ink-faint">טוען את ההקלטה…</p>
          : <p className="rounded-lg bg-[#FBEFD2] px-3 py-2 text-sm text-[#8A5A00]">ההקלטה שמורה בטכנוליין ועדיין אי אפשר להשמיע או לתמלל אותה כאן.</p>}
      </div>
      <div>
        <h3 className="mb-2 text-sm font-bold text-navy">תמלול</h3>
        {busy === 'transcribe' ? (
          <p role="status" className="flex items-center gap-2 rounded-lg bg-[#F5F2EC] px-3 py-3 text-sm text-ink-soft">
            <RefreshCw className="h-4 w-4 animate-spin" aria-hidden /> מתמלל את ההקלטה ב-ElevenLabs…
          </p>
        ) : editable ? (
          <textarea value={text} onChange={e => { setText(e.target.value); setNames(null) }} maxLength={MAX_TRANSCRIPT} rows={5}
            aria-label="תמלול ההקלטה" placeholder="אין עדיין תמלול. אפשר לתמלל או להקליד כאן."
            className="w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-base leading-relaxed text-ink" />
        ) : text ? (
          <p className="whitespace-pre-wrap break-words text-base text-ink">{text}</p>
        ) : (
          <p className="text-sm text-ink-faint">אין עדיין תמלול.</p>
        )}
        {names && (
          <p className="mt-2 text-sm text-ink-soft">
            {names.length
              ? <>זוהו {names.length} שמות: <span className="text-ink">{names.map(n => `${n.name} ${n.relation === 'bat' ? 'בת' : 'בן'} ${n.parentName}`).join(' · ')}</span></>
              : 'לא זוהו שמות בטקסט. תקנו את הטקסט ל"פלוני בן פלונית" לפני האישור.'}
          </p>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-[#B42318]">{error}</p>}
      {editable && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!!busy || !text.trim()} onClick={() => void save(true)} className={`${btn} bg-[#17663F] text-white`}>
            <Check className="h-4 w-4" aria-hidden /> {needsReview ? 'אישור ופתיחת הבקשה' : 'אישור ועדכון השמות'}
          </button>
          <button type="button" disabled={!!busy} onClick={() => void save(false)} className={`${btn} bg-navy text-white`}><Save className="h-4 w-4" aria-hidden /> שמירה</button>
          {playable && <button type="button" disabled={!!busy} onClick={() => void transcribe()} className={`${btn} border border-line bg-white text-navy`}><RefreshCw className="h-4 w-4" aria-hidden /> תמלול מחדש</button>}
        </div>
      )}
    </div>
  )
}
