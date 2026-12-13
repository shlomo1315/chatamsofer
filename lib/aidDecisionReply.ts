import type { SupabaseClient } from '@supabase/supabase-js'
import { getOrCreateReplyToken, verifyReplyToken } from '@/lib/publicToken'

// ─────────────────────────────────────────────────────────────────────────────
// שרשור "הגורם המאשר" בכרטסת של מחלקת סיוע — דרך Resend, בלי Gmail.
//
// 🔴 13.12.2026: השליחה למנהל עברה מ-Gmail API ל-Resend. Gmail היה תלוי באסימון
// Google שפג (invalid_grant), וכל "העבר לאישור המנהל" נכשל. עכשיו המייל יוצא
// ב-Resend עם כתובת תשובה ייחודית office+d<token>@, ותשובת המנהל נקלטת
// ב-webhook של המייל הנכנס (resend-inbound).
//
// 🔴 13.12.2026 (בקשת המשתמש): כל ההתכתבות עם המנהל היא שרשור בכרטסת —
// aid_messages עם channel='manager': המכתב, תזכורות, הודעות המשך של המזכירות
// (direction='staff') ותשובות המנהל (direction='manager'). כל תשובה נוספת
// לשרשור; decision_reply ממשיך להתעדכן כדי שהרשימה והדוחות לא ישתנו.
// ─────────────────────────────────────────────────────────────────────────────

const INBOUND_DOMAIN = 'chasamsofer.info'
const TABLE = 'financial_aid_requests'

/** עוגן שרשור קבוע לבקשה, כדי שכל המיילים ישורשרו אצל המנהל תחת המכתב המקורי */
export const managerThreadAnchor = (id: string) => `<aid-decision-${id}@${INBOUND_DOMAIN}>`

/** כתובת התשובה של המנהל לבקשה הזו, או null אם הנפקת הטוקן נכשלה. */
export async function decisionReplyAddress(db: SupabaseClient, requestId: string): Promise<string | null> {
  const token = await getOrCreateReplyToken(db, 'd', requestId, TABLE)
  return token ? `office+d${token}@${INBOUND_DOMAIN}` : null
}

/** מזהה הבקשה מתוך טוקן תשובה של מנהל (office+d<token>@), או null. */
export async function requestIdFromDecisionToken(db: SupabaseClient, token: string): Promise<string | null> {
  return verifyReplyToken(db, token, 'd')
}

/** כותרות השרשור מול המנהל: תשובה להודעה האחרונה שלו, ובהיעדרה לעוגן הקבוע. */
export async function managerThreadHeaders(db: SupabaseClient, requestId: string): Promise<{ inReplyTo: string; references: string }> {
  const anchor = managerThreadAnchor(requestId)
  const { data } = await db.from('aid_messages')
    .select('message_id, references_chain')
    .eq('source_table', TABLE).eq('request_id', requestId).eq('channel', 'manager').eq('direction', 'manager')
    .not('message_id', 'is', null)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  const last = data as { message_id?: string | null; references_chain?: string | null } | null
  if (!last?.message_id) return { inReplyTo: anchor, references: anchor }
  const refs = [anchor, last.references_chain, last.message_id].filter(Boolean).join(' ')
  return { inReplyTo: last.message_id, references: Array.from(new Set(refs.split(/\s+/).filter(Boolean))).join(' ') }
}

/** רישום מייל שיצא למנהל (המכתב, תזכורת או הודעת המשך) בשרשור. */
export async function recordManagerOutgoing(db: SupabaseClient, requestId: string, row: {
  body: string; senderId?: string | null; senderName: string; attachments?: { filename: string; url: string }[] | null
}): Promise<void> {
  const { error } = await db.from('aid_messages').insert({
    source_table: TABLE, request_id: requestId, channel: 'manager', direction: 'staff',
    body: row.body.slice(0, 20000), sender_id: row.senderId ?? null, sender_name: row.senderName, is_read: true,
    attachments: row.attachments?.length ? row.attachments : null,
  })
  if (error) console.error('[aid-decision] רישום המייל למנהל בשרשור נכשל:', error.message)
}

/**
 * קליטת תשובת המנהל: נוספת לשרשור תמיד. כשהבקשה ממתינה למנהל, הטקסט נשמר
 * גם ב-decision_reply והבקשה עוברת ל"חזר מהמנהל". ההחלטה עצמה נשמרת רק
 * כשהמזכירות לוחצת.
 */
export async function saveDecisionReply(db: SupabaseClient, requestId: string, text: string, meta?: {
  messageId?: string | null; references?: string | null; senderName?: string | null; attachments?: { filename: string; mimeType?: string; url: string }[]
}): Promise<boolean> {
  const files = (meta?.attachments ?? []).filter(f => f.url)
  const body = String(text ?? '').replace(/\r/g, '').trim().slice(0, 5000)
  if (!body && !files.length) return false
  const { error: insErr } = await db.from('aid_messages').insert({
    source_table: TABLE, request_id: requestId, channel: 'manager', direction: 'manager',
    body: body || '(צורפו קבצים)', sender_name: meta?.senderName ?? null,
    message_id: meta?.messageId ?? null, references_chain: meta?.references ?? null,
    attachments: files.length ? files : null, is_read: false,
  })
  if (insErr) console.error('[aid-decision] הוספת תשובת המנהל לשרשור נכשלה:', insErr.message)
  if (!body) return !insErr
  const now = new Date().toISOString()
  const { error } = await db.from(TABLE)
    .update({ decision_reply: body.slice(0, 1000), decision_replied_at: now, updated_at: now })
    .eq('id', requestId)
    .eq('status', 'awaiting_decision')
  if (error) console.error('[aid-decision] שמירת תשובת המנהל נכשלה:', error.message)
  return !insErr || !error
}
