'use client'
import { useRef, useState } from 'react'
import { Upload, Trash2, Mic } from 'lucide-react'
import { VOICE_MESSAGES, tlNameOf, voiceFileUrl, type TlVoiceState, type VoiceId, type VoiceMap } from '@/lib/matchmaker/conferenceVoices'
import { VOICE_TEXTS } from '@/lib/telephony/matchmakers/conferenceTurn'
import { fileToWav8k } from '@/lib/matchmaker/wav'

const API = '/api/admin/matchmaker-grants/conference/voices'
const btnCls = 'h-9 px-3 inline-flex items-center gap-2 rounded-lg font-bold text-sm'

// הקלטות המערכת: כרטיס לכל הודעה בשיחה, עם הטקסט, נגן, העלאה והחלפה. הודעה בלי קובץ מושמעת בטקסט הזמני.
export default function VoicesPanel({ voices, tl, canEdit, onChanged }: { voices: VoiceMap; tl: TlVoiceState | null; canEdit: boolean; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState<VoiceId | null>(null)
  const [error, setError] = useState('')
  const inputs = useRef<Partial<Record<VoiceId, HTMLInputElement | null>>>({})
  const [syncing, setSyncing] = useState(false)
  const [note, setNote] = useState('')
  const [ext, setExt] = useState('')
  const missing = VOICE_MESSAGES.filter(m => !voices[m.id]).length
  // מושמע בטלפון רק קובץ שכבר הועלה לטכנוליין; עד אז ההודעה מוקראת מהטקסט
  const onPhone = (id: VoiceId) => { const f = voices[id]; const n = f ? tlNameOf(f) : null; return !!n && !!tl?.uploaded.includes(n) }
  const waiting = VOICE_MESSAGES.filter(m => voices[m.id] && !onPhone(m.id)).length

  async function sync() {
    setSyncing(true); setError(''); setNote('')
    try {
      const res = await fetch(`${API}/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ext }) })
      const j = await res.json().catch(() => null) as { error?: string; generated?: number; uploaded?: number } | null
      if (!res.ok) setError(j?.error ?? 'הפעולה נכשלה')
      else setNote(`נוצרו ${j?.generated ?? 0} הקלטות בקולך והועלו ${j?.uploaded ?? 0} למרכזיה`)
      await onChanged()
    } finally { setSyncing(false) }
  }

  async function upload(id: VoiceId, file: File) {
    setBusy(id); setError(''); setNote('')
    try {
      const wav = await fileToWav8k(file).catch(() => null)
      if (!wav) { setError('לא הצלחנו לפענח את הקובץ. נסו קובץ שמע אחר (mp3, wav, m4a)'); return }
      const res = await fetch(`${API}/${id}`, { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: wav as BodyInit })
      if (!res.ok) { setError((await res.json().catch(() => null))?.error ?? 'ההעלאה נכשלה'); return }
      const label = VOICE_MESSAGES.find(m => m.id === id)?.label ?? ''
      setNote(tl?.ext ? `ההקלטה "${label}" נשמרה ונשלחת למרכזיה. רעננו בעוד כמה שניות` : `ההקלטה "${label}" נשמרה. כדי שתושמע בטלפון, הזינו את מזהה השלוחה ולחצו על הכפתור הזהוב`)
      await onChanged()
    } finally { setBusy(null) }
  }

  async function remove(id: VoiceId) {
    if (!window.confirm('למחוק את ההקלטה? ההודעה תחזור לטקסט הזמני.')) return
    setBusy(id); setError('')
    try {
      const res = await fetch(`${API}/${id}`, { method: 'DELETE' })
      if (!res.ok) { setError((await res.json().catch(() => null))?.error ?? 'המחיקה נכשלה'); return }
      await onChanged()
    } finally { setBusy(null) }
  }

  return (
    <div className="rounded-xl border border-line bg-paper p-4 space-y-3">
      <div>
        <h3 className="font-bold text-navy">הקלטות המערכת</h3>
        <p className="text-sm text-ink-soft">
          לכל הודעה בשיחה מעלים הקלטה משלכם, בכל פורמט שמע (המרה אוטומטית). בשיחה תושמע ההקלטה, ובהיעדרה הטקסט הזמני.
          {missing > 0 ? ` חסרות ${missing} מתוך ${VOICE_MESSAGES.length} הקלטות.` : ' כל ההודעות מוקלטות.'}
          {waiting > 0 && ` ${waiting} הקלטות עוד לא הועלו למרכזיה, ועד אז מוקרא הטקסט.`}
        </p>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm text-ink-soft">
            מזהה השלוחה בטכנוליין{tl?.ext ? ` (כעת: ${tl.ext})` : ' (לא ידוע עדיין)'}
            <input dir="ltr" inputMode="numeric" value={ext} onChange={e => setExt(e.target.value.replace(/\D/g, ''))}
              placeholder={tl?.ext || 'למשל 12345'} className="block mt-1 h-9 w-40 rounded-lg border border-line bg-white px-2 text-sm" />
          </label>
          <button type="button" disabled={syncing || busy !== null} onClick={sync} className={`${btnCls} bg-gold text-navy disabled:opacity-50`}>
            <Mic className="w-4 h-4" />{syncing ? 'יוצר ומעלה... (עד דקה)' : 'הקלטת החסרות בקולי והעלאה למרכזיה'}
          </button>
        </div>
      )}
      {note && <div role="status" className="rounded-lg bg-green-50 text-green-700 px-3 py-2 text-sm">{note}</div>}
      {tl?.error && !error && <div role="alert" className="rounded-lg bg-amber-50 text-amber-800 px-3 py-2 text-sm">תקלה אחרונה: {tl.error}</div>}
      {error && <div role="alert" className="rounded-lg bg-red-50 text-red-700 px-3 py-2 text-sm">{error}</div>}
      <ol className="space-y-3">
        {VOICE_MESSAGES.map((m, i) => {
          const file = voices[m.id]
          return (
            <li key={m.id} className={`rounded-lg border bg-white p-3 space-y-2 ${file ? 'border-line' : 'border-red-300'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-navy">{i + 1}. {m.label}</span>
                <span className={`text-xs font-bold rounded-full px-2 py-0.5 ${!file ? 'bg-red-50 text-red-700' : onPhone(m.id) ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-800'}`}>
                  {!file ? 'חסר' : onPhone(m.id) ? 'מושמע בטלפון' : 'הוקלט · ממתין להעלאה למרכזיה'}
                </span>
              </div>
              <p className="text-sm text-ink-soft">{VOICE_TEXTS[m.id]}</p>
              <div className="flex flex-wrap items-center gap-2">
                {file && <audio controls preload="none" src={voiceFileUrl(file)} className="h-8 w-full max-w-[240px]" aria-label={`הקלטה: ${m.label}`} />}
                {canEdit && <>
                  <input ref={el => { inputs.current[m.id] = el }} type="file" accept="audio/*" className="hidden" aria-label={`קובץ שמע: ${m.label}`}
                    onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(m.id, f) }} />
                  <button type="button" disabled={busy !== null} onClick={() => inputs.current[m.id]?.click()} className={`${btnCls} bg-navy text-white disabled:opacity-50`}>
                    <Upload className="w-4 h-4" />{busy === m.id ? 'מעלה...' : file ? 'החלפה' : 'העלאה'}
                  </button>
                  {file && <button type="button" disabled={busy !== null} onClick={() => remove(m.id)} className={`${btnCls} border border-line bg-white text-red-700 disabled:opacity-50`}>
                    <Trash2 className="w-4 h-4" />מחיקה
                  </button>}
                </>}
              </div>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
