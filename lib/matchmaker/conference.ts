// רישום לכנס השדכנים: סכמות אימות וסידור הנתונים לטבלה ולאקסל (משותף ל-API ולבדיקות).
import { z } from 'zod'

export const REG_COLS = 'id, phone, caller_phone, name_audio, city_audio, name_text, city_text, terms_accepted_at, created_at, updated_at'

const mobile = z.string().trim().regex(/^05\d{8}$/, 'הנייד חייב להיות עשר ספרות שמתחילות ב-05')

export const registrationPatchSchema = z.object({
  phone: mobile.optional(),
  name_text: z.string().trim().max(200).optional(),
  city_text: z.string().trim().max(200).optional(),
}).refine((r) => Object.values(r).some((v) => v !== undefined), { message: 'אין מה לעדכן' })

export type ConfRegistration = {
  id: string; phone: string; caller_phone: string; name_audio: string; city_audio: string
  name_text: string; city_text: string; terms_accepted_at: string; created_at: string; updated_at: string
}

/** הקלטה נשמרת כנתיב; קישור להשמעה רק אם זה כתובת http(s). */
export const playableUrl = (v: string) => (/^https?:\/\//i.test(v) ? v : null)

/** תא לאקסל: תא שמתחיל בתו נוסחה מנוטרל (הזרקת נוסחאות). */
export function sheetCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

export function matchesSearch(r: ConfRegistration, q: string): boolean {
  const s = q.trim().toLowerCase()
  if (!s) return true
  return [r.phone, r.name_text, r.city_text].some((x) => x.toLowerCase().includes(s))
}
