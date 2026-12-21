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
  { id: 'enter', label: 'כניסה לרישום (הקשה על 1)' },
  { id: 'not_entered', label: 'לא הוקש 1 בכניסה' },
  { id: 'ask_mobile', label: 'בקשת מספר נייד' },
  { id: 'bad_mobile', label: 'נייד לא תקין (ניסיון חוזר)' },
  { id: 'no_caller', label: 'לא זוהה הנייד שממנו התקשרו' },
  { id: 'give_up', label: 'סיום אחרי כמה ניסיונות כושלים' },
  { id: 'ask_name', label: 'בקשת שם משפחה ופרטי' },
  { id: 'ask_city', label: 'בקשת עיר מגורים' },
  { id: 'terms', label: 'תקנון הכנס' },
  { id: 'terms_confirm', label: 'בקשת אישור התקנון (הקשה על 1)' },
  { id: 'not_approved', label: 'התקנון לא אושר' },
  { id: 'tzintuk_confirm', label: 'בקשת אישור קבלת צינתוקים (הקשה על 1)' },
  { id: 'tzintuk_declined', label: 'קבלת צינתוקים לא אושרה' },
  { id: 'thanks', label: 'אישור: ההרשמה נקלטה' },
  { id: 'already', label: 'נרשם כבר' },
  { id: 'fail', label: 'שגיאת שרת (נא להתקשר שוב)' },
  // אישור השתתפות (16.12): ההקלטה שאושרה בקול Herzl Ben, ואחריה בקשת ההקשה לבד (חוזרת כשלא הקישו)
  { id: 'attend_msg', label: 'אישור השתתפות: ההודעה המלאה (גם בשיחה היוצאת)' },
  { id: 'attend_ask', label: 'אישור השתתפות: בקשת ההקשה (חזרה)' },
  { id: 'attend_yes', label: 'אישור השתתפות: הוקש 1' },
  { id: 'attend_no', label: 'אישור השתתפות: הוקש 2' },
  // 20.12: הודעת הכינוס (מקום ושעה) — נרשם שמתקשר לקו שומע אותה במקום אישור ההשתתפות
  { id: 'kenes_ann', label: 'הודעת הכינוס (נרשם שמתקשר לקו)' },
  // 20.12 בלילה: הרישום נסגר — כל מתקשר שומע את ההודעה ומנותק
  { id: 'closed', label: 'הרישום לכנס נסגר' },
  // 21.12: המספר עבר לקו היכל החתם סופר (קוויטל 1 · חלוקת הש"ס 2). הפתיחה בקול Herzl
  { id: 'line_welcome', label: 'קו היכל החתם סופר: פתיחה' },
  { id: 'line_menu', label: 'קו היכל החתם סופר: קוויטל 1, חלוקת הש"ס 2' },
  { id: 'line_shas_soon', label: 'קו היכל החתם סופר: חלוקת הש"ס תיפתח בקרוב' },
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

// ── ההקלטות בטכנוליין ──
// 🔴 2.12: קישור חיצוני (fileLink) אינו מתנגן בטכנוליין: הפתיח שהועלה שתק בשיחה, בדיוק כמו
// ב-24.11 במערכת הראשית (#777). לכן כל הקלטה מועלית גם לאחסון של טכנוליין עצמה, לשלוחה
// שממנה המרכזיה פונה (PBXextensionId), ומושמעת לפי שם הקובץ שם (כמו ביריד). כל עוד ההעלאה
// לא הצליחה, ההודעה מוקראת מהטקסט, כך שלעולם אין שקט.
export const TL_SETTING_KEY = 'matchmakers_voices_tl'

export type TlVoiceState = {
  /** השלוחה בטכנוליין שאליה הועלו הקבצים (PBXextensionId) */
  ext: string
  /** שמות הקבצים שהועלו בהצלחה לשלוחה הזו */
  uploaded: string[]
  /** הודעות שכבר נוצרו פעם אחת בקול המשובט (לא נוצרות שוב גם אם נמחקו) */
  generated: string[]
  /** הכשל האחרון בהעלאה או ביצירה, להצגה במסך */
  error?: string
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export function parseTlState(value: string | null | undefined): TlVoiceState {
  let raw: Record<string, unknown> = {}
  try {
    const j = JSON.parse(value ?? '')
    if (j && typeof j === 'object' && !Array.isArray(j)) raw = j as Record<string, unknown>
  } catch { /* ריק */ }
  return {
    ext: typeof raw.ext === 'string' && /^\d+$/.test(raw.ext) ? raw.ext : '',
    uploaded: strings(raw.uploaded),
    generated: strings(raw.generated),
    ...(typeof raw.error === 'string' && raw.error ? { error: raw.error } : {}),
  }
}

/** שם הקובץ בטכנוליין, נגזר מהקובץ השמור: החלפה = שם חדש = העלאה מחדש. */
export function tlNameOf(file: string): string | null {
  const m = /^([a-z_]+)-([a-f0-9]{12})\.wav$/.exec(file)
  return m ? `mm_${m[1]}_${m[2]}` : null
}

/** הודעות שיש להן הקלטה שעדיין לא הועלתה לשלוחה הזו. */
export function pendingUploads(map: VoiceMap, state: TlVoiceState, ext: string): VoiceId[] {
  const done = new Set(state.ext === ext ? state.uploaded : [])
  return VOICE_MESSAGES.map((m) => m.id).filter((id) => {
    const f = map[id]
    const t = f ? tlNameOf(f) : null
    return !!t && !done.has(t)
  })
}

/** קבצי ההשמעה של הודעה: הקובץ בטכנוליין כשכבר הועלה לשלוחה הזו, ואחרת הטקסט הזמני. */
export function voiceFiles(map: VoiceMap, id: VoiceId, fallbackText: string, tl?: { state: TlVoiceState; ext: string }): TlFile[] {
  const file = map[id]
  const name = file ? tlNameOf(file) : null
  if (name && tl?.ext && tl.state.ext === tl.ext && tl.state.uploaded.includes(name)) return [{ fileName: name }]
  return fallbackText.trim() ? [{ text: fallbackText }] : []
}
