// רישום לכינוס ההורים של הגפן (בתקופת השידוכים) דרך האתר (בנוסף לטלפון). נשמר לאותה טבלה, matchmaker_conference_registrations,
// כך שנרשמי האתר והטלפון מופיעים יחד בלשונית "נרשמים".
//   • call_id = "web:<uuid>" מסמן שהרישום הגיע מהאתר (בטלפון זה מזהה השיחה בטכנוליין).
//   • השם והעיר מוקלדים, ולכן נכנסים ישר ל-name_text / city_text, ו-transcribed_at ממולא
//     כדי שהתמלול ברקע ידלג על השורה. היא מגיעה למסך במצב "לבדיקה".
//   • terms_accepted_at (חובה בטבלה) = זמן ההרשמה, שבו סומן האישור לקבלת צינתוקים והודעות קוליות.
//     האישור חובה: מיקום הכינוס וזמנו נמסרים בצינתוק, ובלי האישור אין הרשמה.
import { z } from 'zod'

export const WEB_CALL_PREFIX = 'web:'

// 21.12, אחרי הכינוס: הרישום באתר נסגר (כמו הקו בטלפון, #1113). הדף מציג הודעת סגירה והשרת דוחה שליחה.
// לפתוח שוב = false.
export const conferenceWeb = { closed: true }
export const CLOSED_TEXT = 'הרישום לכנס נסגר בהצלחה'

/** האם השורה נרשמה דרך האתר (ולא בטלפון). */
export const isWebRegistration = (r: { call_id: string | null }) => !!r.call_id?.startsWith(WEB_CALL_PREFIX)

/** נייד בכל כתיב נפוץ (מקפים, רווחים, 972+) → 05XXXXXXXX. */
export function normalizeMobile(raw: unknown): string {
  let p = String(raw ?? '').replace(/\D/g, '')
  if (p.startsWith('00972')) p = '0' + p.slice(5)
  else if (p.startsWith('972')) p = '0' + p.slice(3)
  return p
}

const text = (label: string) => z.string({ error: `נא למלא ${label}` })
  .transform((s) => s.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(2, `נא למלא ${label}`).max(100, `${label} ארוך מדי`))

export const CONSENT_REQUIRED = 'נא לסמן את האישור לקבלת צינתוקים מהמערכת. כך נמסור לכם את מיקום הכינוס וזמנו.'

export const webRegistrationSchema = z.object({
  phone: z.unknown().transform(normalizeMobile)
    .pipe(z.string().regex(/^05\d{8}$/, 'מספר הנייד צריך להיות עשר ספרות שמתחילות ב-05')),
  name: text('שם מלא'),
  city: text('עיר מגורים'),
  consent: z.unknown().refine((v) => v === true, { message: CONSENT_REQUIRED }),
})

export type WebRegistration = z.infer<typeof webRegistrationSchema>

/** השורה שנשמרת בטבלה. */
export function webRegistrationRow(v: WebRegistration, id: string, now: Date = new Date()) {
  const at = now.toISOString()
  return {
    call_id: `${WEB_CALL_PREFIX}${id}`, phone: v.phone, caller_phone: '',
    name_text: v.name, city_text: v.city, terms_accepted_at: at, transcribed_at: at,
  }
}
