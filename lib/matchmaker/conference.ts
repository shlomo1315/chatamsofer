// רישום לכנס השדכנים: סכמות אימות וסידור הנתונים לטבלה ולאקסל (משותף ל-API ולבדיקות).
import { z } from 'zod'

export const QUESTION_COLS = 'id, seq, position, text, kind, max_digits, min_digits, active'

export const questionSchema = z.object({
  text: z.string().trim().min(1, 'חסר נוסח השאלה').max(400),
  kind: z.enum(['record', 'digits']),
  max_digits: z.number().int().min(1).max(30).default(10),
  min_digits: z.number().int().min(1).max(30).default(1),
  active: z.boolean().default(true),
  position: z.number().int().min(0).max(10000).optional(),
}).refine((q) => q.min_digits <= q.max_digits, { message: 'מינימום הספרות גדול מהמקסימום' })

export const questionPatchSchema = z.object({
  text: z.string().trim().min(1).max(400),
  kind: z.enum(['record', 'digits']),
  max_digits: z.number().int().min(1).max(30),
  min_digits: z.number().int().min(1).max(30),
  active: z.boolean(),
  position: z.number().int().min(0).max(10000),
}).partial().refine((q) => Object.keys(q).length > 0, { message: 'אין מה לעדכן' })

export const registrationPatchSchema = z.object({
  phone: z.string().trim().max(30).optional(),
  answers: z.record(z.string().uuid(), z.string().max(500)).optional(),
}).refine((r) => r.phone !== undefined || r.answers !== undefined, { message: 'אין מה לעדכן' })

export type ConfQuestion = { id: string; seq: number; position: number; text: string; kind: 'record' | 'digits'; max_digits: number; min_digits: number; active: boolean }
export type ConfRegistration = { id: string; phone: string; answers: Record<string, string>; completed: boolean; created_at: string; updated_at: string }

/** הקלטה נשמרת כנתיב; קישור להשמעה רק אם זה כתובת http(s). */
export const playableUrl = (v: string) => (/^https?:\/\//i.test(v) ? v : null)

/** תא לאקסל: הקלטה מוצגת כקישור/נתיב, ותא שמתחיל בתו נוסחה מנוטרל (הזרקת נוסחאות). */
export function sheetCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

export function matchesSearch(r: ConfRegistration, q: string): boolean {
  const s = q.trim().toLowerCase()
  if (!s) return true
  return r.phone.toLowerCase().includes(s) || Object.values(r.answers).some((a) => a.toLowerCase().includes(s))
}
