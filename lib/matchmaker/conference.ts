// רישום לכנס השדכנים: סכמות אימות וסידור הנתונים לטבלה ולאקסל (משותף ל-API ולבדיקות).
import { z } from 'zod'

export const REG_COLS = 'id, call_id, phone, caller_phone, name_audio, city_audio, name_text, city_text, terms_accepted_at, created_at, updated_at, '
  + 'name_file_id, city_file_id, name_storage, city_storage, name_transcript, city_transcript, city_suggested, '
  + 'transcribed_at, transcribe_error, reviewed_at, reviewed_by'

const mobile = z.string().trim().regex(/^05\d{8}$/, 'הנייד חייב להיות עשר ספרות שמתחילות ב-05')

export const registrationPatchSchema = z.object({
  phone: mobile.optional(),
  name_text: z.string().trim().max(200).optional(),
  city_text: z.string().trim().max(200).optional(),
  /** true = אושר במשרד (שם ועיר נבדקו מול ההקלטה), false = ביטול האישור */
  approve: z.boolean().optional(),
}).refine((r) => Object.values(r).some((v) => v !== undefined), { message: 'אין מה לעדכן' })

export type ConfRegistration = {
  id: string; call_id: string | null; phone: string; caller_phone: string; name_audio: string; city_audio: string
  name_text: string; city_text: string; terms_accepted_at: string; created_at: string; updated_at: string
  name_file_id: string; city_file_id: string; name_storage: string; city_storage: string
  name_transcript: string | null; city_transcript: string | null; city_suggested: string
  transcribed_at: string | null; transcribe_error: string; reviewed_at: string | null; reviewed_by: string
}

export type ConfKind = 'name' | 'city'

/** מצב השורה במסך: ממתין לתמלול → לבדיקה → אושר. תקלה = התמלול נכשל (אפשר לנסות שוב). */
export type ConfStatus = 'pending' | 'error' | 'review' | 'approved'

export function regStatus(r: Pick<ConfRegistration, 'transcribed_at' | 'transcribe_error' | 'reviewed_at'>): ConfStatus {
  if (r.reviewed_at) return 'approved'
  if (r.transcribe_error) return 'error'
  if (!r.transcribed_at) return 'pending'
  return 'review'
}

export const STATUS_LABEL: Record<ConfStatus, string> = {
  pending: 'ממתין לתמלול', error: 'תקלה בתמלול', review: 'לבדיקה', approved: 'אושר',
}

/** האם יש הקלטה שאפשר לשמוע (עותק אצלנו או מזהה קובץ בטכנוליין). */
export const hasAudio = (r: ConfRegistration, k: ConfKind) => !!(r[`${k}_storage`] || r[`${k}_file_id`])

/** ניקוי תמלול לערך סופי: בלי נקודה/פסיק בסוף, רווח יחיד. התמלול הגולמי נשמר בנפרד כפי שהוא. */
export function cleanTranscript(t: string | null | undefined): string {
  return String(t ?? '').replace(/\s+/g, ' ').trim().replace(/^[\s.,!?…-]+|[\s.,!?…-]+$/g, '').trim()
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
  return [r.phone, r.name_text, r.city_text, r.name_transcript ?? '', r.city_transcript ?? '']
    .some((x) => x.toLowerCase().includes(s))
}
