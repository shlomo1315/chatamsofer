import type { SupabaseClient } from '@supabase/supabase-js'
import { getOrCreateReplyToken, verifyReplyToken } from '@/lib/publicToken'

// ─────────────────────────────────────────────────────────────────────────────
// תשובת המנהל לבקשת סיוע — דרך Resend, בלי Gmail.
//
// 🔴 13.12.2026: השליחה למנהל עברה מ-Gmail API ל-Resend. Gmail היה תלוי באסימון
// Google שפג (invalid_grant), וכל "העבר לאישור המנהל" נכשל. עכשיו המייל יוצא
// ב-Resend עם כתובת תשובה ייחודית office+d<token>@, ותשובת המנהל נקלטת
// ב-webhook של המייל הנכנס (resend-inbound) — אותו מנגנון כמו בירור מול המבקש (+a).
// ─────────────────────────────────────────────────────────────────────────────

const INBOUND_DOMAIN = 'chasamsofer.info'
const TABLE = 'financial_aid_requests'

/** כתובת התשובה של המנהל לבקשה הזו, או null אם הנפקת הטוקן נכשלה. */
export async function decisionReplyAddress(db: SupabaseClient, requestId: string): Promise<string | null> {
  const token = await getOrCreateReplyToken(db, 'd', requestId, TABLE)
  return token ? `office+d${token}@${INBOUND_DOMAIN}` : null
}

/** מזהה הבקשה מתוך טוקן תשובה של מנהל (office+d<token>@), או null. */
export async function requestIdFromDecisionToken(db: SupabaseClient, token: string): Promise<string | null> {
  return verifyReplyToken(db, token, 'd')
}

/**
 * שמירת תשובת המנהל. ההחלטה עצמה נשמרת רק כשהמזכירות לוחצת (כמו קודם);
 * כאן רק נשמר הטקסט, והבקשה עוברת ל"חזר מהמנהל".
 */
export async function saveDecisionReply(db: SupabaseClient, requestId: string, text: string): Promise<boolean> {
  const body = String(text ?? '').replace(/\r/g, '').trim().slice(0, 1000)
  if (!body) return false
  const now = new Date().toISOString()
  const { data, error } = await db.from(TABLE)
    .update({ decision_reply: body, decision_replied_at: now, updated_at: now })
    .eq('id', requestId)
    .eq('status', 'awaiting_decision')
    .select('id')
  if (error) { console.error('[aid-decision] שמירת תשובת המנהל נכשלה:', error.message); return false }
  return (data ?? []).length > 0
}
