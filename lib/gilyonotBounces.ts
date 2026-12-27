import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { addUnsubscribe } from './unsubscribe'

// ─────────────────────────────────────────────────────────────────────────────
// כתובות שחוזרות בגיליונות יוצאות מהרשימה, כדי לשמור על המוניטין של הדומיין.
//
// 🔴 הרקע (10.12): בוישלח חזרו 292 כתובות ובוישב 322, וכל ה-292 חזרו שוב.
// כמעט כולן מסווגות Transient (gmil.com, gmaij.com וכו'), ולכן הכלל הישן
// (רק hard או ספאם, ורק למנוי רשום) לא הוציא אף אחת, ואותן כתובות מתות קיבלו
// מייל כל שבוע.
//
// הכלל: כתובת "מתה" אם חזרה בשני גיליונות שונים (כל סוג חזרה), או חזרה פעם
// אחת לצמיתות (Permanent/hard), או סימנה ספאם. נבדק בשני מקומות:
//   1. בהקפאת הרשימה (loadDeadEmails ← resolveRecipients): לא נכנסת למשלוח.
//   2. ב-webhook של Resend (trackGilyonDelivery): מנוי מסומן unsubscribed,
//      ונמען מרשימה חיצונית (בלי subscriber_id) נרשם בטבלת unsubscribes,
//      אותה טבלה שקישור ההסרה /api/gilyonot/optout כותב אליה.
// ─────────────────────────────────────────────────────────────────────────────

const HARD = /^(hard|permanent)$/i

export const isHardBounce = (bounceType: unknown) => HARD.test(String(bounceType ?? '').trim())

export interface BounceRow {
  email: string
  issue_id: string
  bounce_type: string | null
  bounced_at: string | null
  complained_at: string | null
}

/** הכתובות שאסור לשלוח אליהן עוד, מתוך שורות המשלוח שחזרו או סומנו כספאם. */
export function deadEmailsFrom(rows: BounceRow[]): Set<string> {
  const dead = new Set<string>()
  const issuesByEmail = new Map<string, Set<string>>()
  for (const r of rows) {
    const email = String(r.email ?? '').trim().toLowerCase()
    if (!email) continue
    if (r.complained_at || (r.bounced_at && isHardBounce(r.bounce_type))) { dead.add(email); continue }
    if (!r.bounced_at) continue
    let issues = issuesByEmail.get(email)
    if (!issues) issuesByEmail.set(email, issues = new Set())
    issues.add(r.issue_id)
    if (issues.size >= 2) dead.add(email)
  }
  return dead
}

/** שאילתה אחת (בדפים, בגלל תקרת 1000 השורות) על כל המשלוחים שחזרו או סומנו כספאם. */
export async function loadDeadEmails(db: SupabaseClient): Promise<Set<string>> {
  const { rows, error } = await fetchAllRows<BounceRow>((from, to) => db.from('gilyonot_deliveries')
    .select('email, issue_id, bounce_type, bounced_at, complained_at')
    .or('bounced_at.not.is.null,complained_at.not.is.null')
    .order('id').range(from, to) as unknown as PromiseLike<{ data: BounceRow[] | null; error: { message: string } | null }>)
  if (error) throw new Error('טעינת הכתובות שחזרו נכשלה')
  return deadEmailsFrom(rows)
}

/** האם הכתובת כבר חזרה בגיליון אחר. */
async function bouncedInOtherIssue(db: SupabaseClient, email: string, issueId: string): Promise<boolean> {
  const { data } = await db.from('gilyonot_deliveries').select('id')
    .eq('email', email).neq('issue_id', issueId).not('bounced_at', 'is', null).limit(1)
  return (data?.length ?? 0) > 0
}

/** האירועים של Resend שמעדכנים משלוח גיליון. */
export const GILYON_EVENTS = new Set(['email.delivered', 'email.bounced', 'email.complained', 'email.failed', 'email.suppressed'])

/** הסיבה ש-Resend נותן לכישלון אחרי שכבר קיבל את המייל. */
export function resendFailureReason(type: string, data: Record<string, unknown>): string {
  const d = (data[type.replace(/^email\./, '')] ?? {}) as Record<string, unknown>
  const reason = String(d.reason ?? d.message ?? '').trim() || 'לא נמסרה סיבה'
  const by = data.provider === 'Amazon' ? 'Amazon' : 'Resend'
  return `${type === 'email.suppressed' ? `הכתובת חסומה אצל ${by}` : `נכשל אצל ${by}`}: ${reason}`.slice(0, 300)
}

/**
 * אירוע על משלוח גיליון: מסירה, חזרה, ספאם או כישלון. נקרא מ-resend-events ומ-ses-events.
 * false = אין משלוח עם המזהה הזה. תקלת מסד נזרקת, כדי שהדיווח לא יאבד בשקט.
 */
export async function trackGilyonDelivery(db: SupabaseClient, resendId: string, type: string, data: Record<string, unknown>): Promise<boolean> {
  const { data: found, error: findErr } = await db.from('gilyonot_deliveries')
    .select('id, issue_id, email, subscriber_id').eq('resend_id', resendId).maybeSingle()
  if (findErr) throw new Error(`איתור המשלוח נכשל: ${findErr.message}`)
  if (!found) return false
  const delivery = found as { id: string; issue_id: string; email: string; subscriber_id: string | null }
  // 23.12 ויחי: Resend קיבל 11,311 מיילים וכ-10,000 נכשלו אצלו אחר כך, ואצלנו הם נשארו "נשלח".
  // כישלון כזה אינו אומר שהכתובת פגומה, ולכן הנמען לא מוסר מהרשימה.
  if (type === 'email.failed' || type === 'email.suppressed') {
    const { error } = await db.from('gilyonot_deliveries').update({ status: 'failed', error: resendFailureReason(type, data) }).eq('id', delivery.id)
    if (error) throw new Error(`רישום הכישלון נכשל: ${error.message}`)
    return true
  }
  const now = new Date().toISOString()
  const bounceType = String((data.bounce as Record<string, unknown> | undefined)?.type ?? '')
  const complained = type === 'email.complained'
  const bounced = type === 'email.bounced'
  const patch: Record<string, unknown> =
    type === 'email.delivered' ? { delivered_at: now }
    : bounced ? { bounced_at: now, bounce_type: bounceType.slice(0, 40) || null }
    : { complained_at: now }
  const { error: patchErr } = await db.from('gilyonot_deliveries').update(patch).eq('id', delivery.id)
  if (patchErr) throw new Error(`רישום הדיווח נכשל: ${patchErr.message}`)

  // ספאם או חזרה לצמיתות: יוצאת מיד. חזרה זמנית: רק אם כבר חזרה בגיליון אחר.
  let remove = complained || (bounced && isHardBounce(bounceType))
  if (!remove && bounced) remove = await bouncedInOtherIssue(db, delivery.email, delivery.issue_id)
  if (!remove) return true

  if (delivery.subscriber_id) {
    const { error } = await db.from('gilyonot_subscribers').update({ status: 'unsubscribed', unsubscribed_at: now, updated_at: now })
      .eq('id', delivery.subscriber_id).eq('status', 'active')
    if (error) throw new Error(`הסרת המנוי נכשלה: ${error.message}`)
  } else {
    // נמען מרשימה חיצונית: אין שורת מנוי, ולכן נרשם ברשימת ההסרות הכללית (מסוננת בכל רשימות הגיליונות)
    await addUnsubscribe(db, delivery.email, complained ? 'complaint' : 'bounce')
  }
  return true
}
