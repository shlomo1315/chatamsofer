'use client'
import { useEffect, useState } from 'react'
import { Phone, Loader2, Save } from 'lucide-react'

// ─────────────────────────────────────────────────────────────────────────────
// מה המתקשר שומע בבחירת המוקד בטלפון — שלב אחרי שלב, עם עריכה במקום.
// אותו מקור נתונים כמו מסך הטכנוליין (/api/admin/phone/holiday/messages),
// כך שמה שנשמר כאן הוא בדיוק מה שמוקרא בשיחה הבאה.
// ─────────────────────────────────────────────────────────────────────────────

type Meta = { key: string; label: string; defaultText: string; placeholders?: string[]; allowAudio?: boolean }
type Msgs = Record<string, { text: string; audio?: string | null }>

const STEPS: { key: string; when: string }[] = [
  { key: 'phase_menu_centers', when: 'תפריט החלוקה אחרי סגירת הרישום (מקש 1 = בחירת מוקד)' },
  { key: 'centers_ask_id', when: 'בקשת תעודת זהות או דרכון' },
  { key: 'centers_deep_review', when: 'משפחה בבדיקה מעמיקה: השיחה מסתיימת' },
  { key: 'centers_not_pending', when: 'הכרטסת לא בסטטוס ממתין: השיחה מסתיימת' },
  { key: 'center_already', when: 'כבר נבחר מוקד: שומעים אותו ואי אפשר לשנות' },
  { key: 'ask_region', when: 'בחירת אזור' },
  { key: 'ask_city_intro', when: 'הקדמה לרשימת הערים' },
  { key: 'ask_city', when: 'רשימת הערים' },
  { key: 'center_full', when: 'המוקד שנבחר מלא' },
  { key: 'center_confirm', when: 'אישור סופי: אין אפשרות לשנות אחרי האישור' },
  { key: 'center_success_lock', when: 'נשמר בהצלחה' },
  { key: 'center_voucher_notice', when: 'הודעה על שליחת השובר במייל ובפקס' },
]

export default function CentersPhoneFlow({ canEdit }: { canEdit: boolean }) {
  const [meta, setMeta] = useState<Meta[] | null>(null)
  const [msgs, setMsgs] = useState<Msgs>({})
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    fetch('/api/admin/phone/holiday/messages')
      .then(r => r.json())
      .then(j => { setMeta(j.meta ?? []); setMsgs(j.messages ?? {}) })
      .catch(() => setNote({ ok: false, text: 'שגיאה בטעינת הנוסחים' }))
  }, [])

  const dirty = Object.keys(draft).length > 0

  async function save() {
    setBusy(true); setNote(null)
    const messages: Msgs = { ...msgs }
    for (const [k, t] of Object.entries(draft)) messages[k] = { ...messages[k], text: t }
    const r = await fetch('/api/admin/phone/holiday/messages', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages }),
    })
    const j = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) return setNote({ ok: false, text: j.error ?? 'שגיאה בשמירה' })
    setMsgs(j.messages ?? messages); setDraft({})
    setNote({ ok: true, text: 'נשמר. נכנס לשיחה הבאה.' })
  }

  return (
    <section className="bg-[#fffdf8] border border-[#e3dbcc] rounded-[14px] p-5 flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Phone size={18} className="text-[#1e3d73]" />
        <h3 className="font-extrabold text-[#132a52]">מה שומעים בטלפון בבחירת המוקד</h3>
      </div>
      <p className="text-sm text-[#6b6352]">לפי סדר השיחה. אפשר לערוך כל נוסח כאן, והוא נשמר במסך הטכנוליין.</p>
      {!meta ? (
        <p className="text-sm text-[#6b6352] inline-flex items-center gap-2">
          {note ? note.text : <><Loader2 size={14} className="animate-spin" /> טוען…</>}
        </p>
      ) : (
        <ol className="flex flex-col gap-4">
          {STEPS.map((s, i) => {
            const m = meta.find(x => x.key === s.key)
            if (!m) return null
            const text = draft[s.key] ?? msgs[s.key]?.text ?? m.defaultText
            const missing = (m.placeholders ?? []).filter(p => !text.includes(`{${p}}`))
            return (
              <li key={s.key} className="flex gap-3">
                <span className="w-7 h-7 shrink-0 rounded-full grid place-items-center text-[13px] font-bold border border-[#cbbfa8] text-[#465068]">{i + 1}</span>
                <div className="min-w-0 flex-1 flex flex-col gap-1.5">
                  <label htmlFor={`cpf-${s.key}`} className="text-sm font-bold text-[#132a52]">{s.when}</label>
                  <textarea id={`cpf-${s.key}`} rows={3} value={text} disabled={!canEdit}
                    onChange={e => setDraft(d => ({ ...d, [s.key]: e.target.value }))}
                    className="w-full rounded-xl border border-[#e3dbcc] bg-white p-3 text-sm leading-relaxed text-[#132a52]" />
                  {missing.length > 0 && (
                    <span className="text-xs font-bold text-red-700">חובה להשאיר: {missing.map(p => `{${p}}`).join(' ')}</span>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {canEdit && meta && (
        <div className="flex items-center gap-3 flex-wrap">
          <button type="button" onClick={save} disabled={!dirty || busy}
            className="inline-flex items-center gap-2 rounded-xl bg-[#132a52] px-4 py-2 text-sm font-bold text-white disabled:opacity-40">
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} שמור שינויים
          </button>
          {dirty && <button type="button" onClick={() => setDraft({})} className="text-sm font-bold text-[#465068]">ביטול</button>}
          {note && <span className={`text-sm font-bold ${note.ok ? 'text-green-700' : 'text-red-700'}`}>{note.text}</span>}
        </div>
      )}
    </section>
  )
}
