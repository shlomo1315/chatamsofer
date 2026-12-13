import type { SupabaseClient } from '@supabase/supabase-js'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'

// ─────────────────────────────────────────────────────────────────────────────
// שליחת מייל תפעולי בעדיפות גבוהה — קוד אימות חד-פעמי.
//
// הניתוב עצמו (Gmail לנמעני ג'ימייל, Resend לכל השאר) חי ב-lib/sendMail ליד
// GMAIL ROUTING, וחל על כל המיילים התפעוליים. כאן רק נקבעים שני דברים
// שייחודיים לקוד האימות:
//
//   • gmailPriority: 'high' — לקוד האימות שמורה מכסה יומית גדולה יותר משאר
//     המיילים. הוא היחיד שחוסם אדם מלהשלים הרשמה; אישור הרשמה שמתעכב מעצבן,
//     קוד אימות שלא מגיע עוצר את התהליך כולו.
//
//   • כתובת שולח ייעודית, שברור ממנה שאין להשיב אליה. ⚠️ במסלול Gmail היא
//     תיתפס רק אם היא מוגדרת בחשבון כ-"Send mail as" ומאומתת; אחרת Gmail
//     מתעלם ושולח מהכתובת הראשית, בלי להיכשל ובלי להתריע.
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_FROM_NAME = 'היכל החתם סופר'
const FROM_EMAIL = (process.env.VERIFY_FROM_EMAIL || '').trim() || 'noreply@chasamsofer.info'

// 🔴 13.12.2026: VERIFY_FROM_NAME בסודות היה 66 תווים, ו-Resend דחה כל קוד אימות
// ("The email address length is more than 320 characters") מ-09.12 לפחות — אף
// אחד לא יכול היה לאמת מייל באף טופס. שם שולח ארוך או עם תווים שוברי-כותרת
// נופל לשם הקבוע, ושגיאת שולח מקבלת ניסיון נוסף עם השם הקבוע.
export function safeFromName(raw: string | undefined): string {
  const v = String(raw ?? '').replace(/["<>@,;:\\\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim()
  return v && v.length <= 30 ? v : DEFAULT_FROM_NAME
}
const FROM_NAME = safeFromName(process.env.VERIFY_FROM_NAME)

export interface TransactionalResult { ok: boolean; via: 'gmail' | 'resend'; id?: string; error?: string }

/**
 * שליחת מייל קוד אימות. admin אינו בשימוש עוד (המונה היומי מנוהל ב-sendMail),
 * ונשאר בחתימה כדי לא לשנות את הקוראים.
 */
export async function sendTransactionalMail(
  _admin: SupabaseClient | null,
  to: string,
  subject: string,
  html: string,
): Promise<TransactionalResult> {
  const send = (fromEmail: string, fromName: string) => deliverMail(to, subject, html, undefined, {
    ...mailFor('igud'),
    fromEmail, fromName,
    skipLog: true, transactional: true, gmailPriority: 'high',
  })
  let res = await send(FROM_EMAIL, FROM_NAME)
  // שגיאת אימות של כתובת השולח ⇒ ניסיון אחד נוסף עם השולח הקבוע
  if ((!res || !res.ok) && /address|from|320|invalid/i.test(String(res?.error ?? ''))) {
    console.error('[transactional] שליחה נדחתה, ניסיון חוזר עם השולח הקבוע:', res?.error)
    res = await send('noreply@chasamsofer.info', DEFAULT_FROM_NAME)
  }
  if (!res || !res.ok) return { ok: false, via: 'resend', error: res?.error }
  // היעדר מזהה Resend פירושו שההודעה יצאה במסלול Gmail.
  return { ok: true, via: res.id ? 'resend' : 'gmail', id: res.id }
}
