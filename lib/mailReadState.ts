import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 17.12.2026 (y@: "המיילים נהיים לי לבד כדואר שנקרא, אני מפספס הרבה מיילים").
// השורש: is_read של inbound_emails משותף לכל הצוות. כל מי שיש לו גישה לתיבה
// (מנהל, מזכירה אחרת) ופתח מייל — סימן אותו כנקרא גם אצל בעל התיבה.
// מעכשיו "נקרא" הוא אישי: אירוע 'seen' ב-mail_events לכל משתמש שפתח.
// ⚠️ 'seen' ולא 'read': אירועי 'read' נספרים בסטטיסטיקת הדואר (mail/stats).
// ⚠️ מייל שהתקבל לפני PER_USER_READ_SINCE נשאר במצב המשותף הישן — אין לו
//    היסטוריית פתיחה אישית, וכולו היה נראה פתאום כלא-נקרא.
// ─────────────────────────────────────────────────────────────────────────────
export const SEEN_EVENT = 'seen'
export const PER_USER_READ_SINCE = '2026-12-17T00:00:00.000Z'
const SINCE_MS = Date.parse(PER_USER_READ_SINCE)
/** מייל אישי שלא נפתח יותר מזה — לא נספר כממתין (המונה רץ כל כמה דקות). */
export const PER_USER_WINDOW_DAYS = 120

export function isPerUser(receivedAt: string | null | undefined): boolean {
  const t = Date.parse(String(receivedAt ?? ''))
  return Number.isFinite(t) && t >= SINCE_MS
}

/** האם המייל נקרא — בעיני המשתמש הזה. */
export function readFor(m: { id: string; received_at?: string | null; is_read?: boolean | null }, seen: Set<string>): boolean {
  return isPerUser(m.received_at) ? seen.has(m.id) : !!m.is_read
}

const CHUNK = 200

/** אילו מהמיילים המשתמש כבר פתח. */
export async function seenByUser(db: SupabaseClient, userId: string, ids: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data } = await db.from('mail_events').select('message_id')
      .eq('user_id', userId).eq('event_type', SEEN_EVENT).in('message_id', ids.slice(i, i + CHUNK))
    for (const r of (data ?? []) as { message_id: string }[]) out.add(r.message_id)
  }
  return out
}

/** כל מה שהמשתמש פתח מאז תחילת חלון הספירה. */
export async function allSeenByUser(db: SupabaseClient, userId: string, sinceIso: string): Promise<Set<string>> {
  const { rows } = await fetchAllRows<{ message_id: string }>((from, to) => db.from('mail_events').select('message_id')
    .eq('user_id', userId).eq('event_type', SEEN_EVENT).gte('created_at', sinceIso)
    .order('created_at', { ascending: true }).range(from, to) as unknown as PromiseLike<{ data: { message_id: string }[] | null; error: { message: string } | null }>)
  return new Set(rows.map(r => r.message_id))
}

/** סימון כנקרא / כלא-נקרא — למשתמש הזה בלבד. */
export async function setSeen(db: SupabaseClient, userId: string, ids: string[], seen: boolean): Promise<void> {
  if (!ids.length) return
  if (!seen) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      await db.from('mail_events').delete()
        .eq('user_id', userId).eq('event_type', SEEN_EVENT).in('message_id', ids.slice(i, i + CHUNK))
    }
    return
  }
  const have = await seenByUser(db, userId, ids)
  const rows = ids.filter(id => !have.has(id)).map(message_id => ({
    message_id, thread_id: message_id, event_type: SEEN_EVENT, user_id: userId, label_ids: [], from_email: '', subject: '',
  }))
  for (let i = 0; i < rows.length; i += CHUNK) await db.from('mail_events').insert(rows.slice(i, i + CHUNK))
}

/** ספירת הלא-נקראים האישיים לפי תיבה (to_email). */
export function countUnseen(rows: { id: string; to_email: string | null }[], seen: Set<string>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) {
    if (seen.has(r.id) || !r.to_email) continue
    out[r.to_email] = (out[r.to_email] ?? 0) + 1
  }
  return out
}

/** תחילת חלון הספירה האישית: המאוחר מבין תאריך המעבר ל-120 הימים האחרונים. */
export function perUserWindowStart(now = Date.now()): string {
  return new Date(Math.max(SINCE_MS, now - PER_USER_WINDOW_DAYS * 86_400_000)).toISOString()
}
