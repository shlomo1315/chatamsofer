// הקלטות המערכת של רישום הכנס בטלפון: שלמה מעלה קובץ לכל הודעה, ואם אין קובץ מושמע הטקסט הזמני.
// ההגדרה היא JSON יחיד ב-app_settings: { מזהה-הודעה: שם-קובץ }. הקובץ עצמו נשמר ב-documents ומוגש בכתובת ציבורית.
// קובץ טהור (בלי מסד), משותף לשרת, לשיחה ולממשק.
import type { TlFile } from '@/lib/telephony/types'

export const VOICES_SETTING_KEY = 'matchmakers_voices'
export const VOICES_BUCKET = 'documents'
export const VOICES_DIR = 'matchmaker-voice'
export const VOICES_URL_BASE = '/api/telephony/matchmaker-voice'

/** ההודעות לפי סדר השיחה. הטקסט הזמני של כל אחת נמצא ב-conferenceTurn (VOICE_TEXTS). */
export const VOICE_MESSAGES = [
  { id: 'intro', label: 'פתיח' },
  { id: 'ask_mobile', label: 'בקשת מספר נייד' },
  { id: 'bad_mobile', label: 'נייד לא תקין (ניסיון חוזר)' },
  { id: 'no_caller', label: 'לא זוהה הנייד שממנו התקשרו' },
  { id: 'give_up', label: 'סיום אחרי כמה ניסיונות כושלים' },
  { id: 'ask_name', label: 'בקשת שם משפחה ופרטי' },
  { id: 'ask_city', label: 'בקשת עיר מגורים' },
  { id: 'terms', label: 'תקנון הכנס' },
  { id: 'terms_confirm', label: 'בקשת אישור התקנון (הקשה על 1)' },
  { id: 'not_approved', label: 'התקנון לא אושר' },
  { id: 'thanks', label: 'אישור: ההרשמה נקלטה' },
  { id: 'already', label: 'נרשם כבר' },
  { id: 'fail', label: 'שגיאת שרת (נא להתקשר שוב)' },
] as const

export type VoiceId = (typeof VOICE_MESSAGES)[number]['id']
export type VoiceMap = Partial<Record<VoiceId, string>>

const IDS = new Set<string>(VOICE_MESSAGES.map((m) => m.id))
export const isVoiceId = (v: string): v is VoiceId => IDS.has(v)

/** שם קובץ שנוצר בשרת: מזהה ההודעה, מקף ו-12 תווי hex. */
export const VOICE_FILE_RE = /^([a-z_]+)-[a-f0-9]{12}\.wav$/
export const voiceFileUrl = (file: string, site = '') => `${site}${VOICES_URL_BASE}/${file}`

/** ההגדרה כפי שנשמרה → מפה תקינה בלבד (מזהה מוכר ושם קובץ שנוצר בשרת). */
export function parseVoiceMap(value: string | null | undefined): VoiceMap {
  let raw: unknown
  try { raw = JSON.parse(value ?? '') } catch { return {} }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: VoiceMap = {}
  for (const [id, file] of Object.entries(raw)) {
    if (isVoiceId(id) && typeof file === 'string' && VOICE_FILE_RE.exec(file)?.[1] === id) out[id] = file
  }
  return out
}

/** קבצי ההשמעה של הודעה: ההקלטה שהועלתה, ואם אין, הטקסט הזמני. */
export function voiceFiles(map: VoiceMap, id: VoiceId, fallbackText: string, site: string): TlFile[] {
  const file = map[id]
  if (file) return [{ fileLink: voiceFileUrl(file, site), fileName: file }]
  return fallbackText.trim() ? [{ text: fallbackText }] : []
}
