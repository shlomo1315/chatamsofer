// תמלול הקלטה קצרה בעברית דרך ElevenLabs (Speech-to-Text, מודל scribe).
// מודול צד-שרת בלבד. המפתח משותף עם ה-TTS (app_settings 'elevenlabs_tts' / ENV).
// תיעוד: https://elevenlabs.io/docs/api-reference/speech-to-text
//
// 🔴 רץ בתוך שיחת טלפון חיה — ולכן תקרת זמן קשיחה וכישלון שקט:
// null פירושו "אין תמלול", והשיחה ממשיכה כמו לפני שהתמלול נוסף.
// אסור שתקלה אצל ElevenLabs תנתק מתקשר באמצע הזמנה.
//
// ⚠️ נבדק 05.10: scribe_v1 + language_code=heb החזיר במדויק
// "שלמה כהן, רחוב חזון איש שלושים ושתיים, דירה ארבע" תוך ~1.2 שניות.
// ⚠️ נבדק 07.12 על הקלטות כנס השדכנים: scribe_v2 שיבש שמות ("משה סטויסל" → "מוישה סויסו"),
// ולכן נשארים על scribe_v1.
import { getElevenConfig } from './elevenTts'

const STT_URL = 'https://api.elevenlabs.io/v1/speech-to-text'
const STT_MODEL = 'scribe_v1'

type SttOpts = { timeoutMs?: number; filename?: string; mimeType?: string }

export async function transcribeHebrew(audio: ArrayBuffer, opts: SttOpts = {}): Promise<string | null> {
  const r = await transcribeHebrewDetailed(audio, opts)
  return r.ok && r.text ? r.text : null
}

/**
 * כמו transcribeHebrew, אבל מבדיל בין "ההקלטה שקטה" (ok + טקסט ריק) לבין תקלה (ok=false).
 * ⚠️ 07.12: במסך הכנס "לא זוהה דיבור" ו"התמלול נכשל, נסו שוב" הן שתי הודעות שונות.
 */
export async function transcribeHebrewDetailed(
  audio: ArrayBuffer, opts: SttOpts = {},
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  const timeoutMs = opts.timeoutMs ?? 6000
  try {
    const cfg = await getElevenConfig()
    if (!cfg?.apiKey) return { ok: false, error: 'לא הוגדר מפתח ElevenLabs' }

    const fd = new FormData()
    fd.append('model_id', STT_MODEL)
    fd.append('language_code', 'heb')
    fd.append('tag_audio_events', 'false')
    fd.append('file', new Blob([audio], { type: opts.mimeType ?? 'audio/wav' }), opts.filename ?? 'recording.wav')

    const res = await fetch(STT_URL, {
      method: 'POST',
      headers: { 'xi-api-key': cfg.apiKey },
      body: fd,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      console.warn(`[elevenStt] ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`)
      return { ok: false, error: `ElevenLabs החזיר שגיאה ${res.status}` }
    }
    // ⚠️ 07.12: התקבל פעם דף HTML במקום JSON (תקלה חולפת) — זו תקלה, לא "שקט"
    const j = await res.json().catch(() => null) as { text?: string } | null
    if (!j) return { ok: false, error: 'תשובה לא תקינה מ-ElevenLabs' }
    return { ok: true, text: String(j.text ?? '').replace(/\s+/g, ' ').trim() }
  } catch (e) {
    console.warn('[elevenStt] נכשל:', e instanceof Error ? e.message : e)
    return { ok: false, error: 'התמלול לא הגיב בזמן' }
  }
}
