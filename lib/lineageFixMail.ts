import { randomBytes } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadLineageFault } from '@/lib/lineageFaultLoad'
import { checkLinkChain, fixStatusEmail, latestLinkSubmission, linkReplyText, planRecheck } from '@/lib/lineageFixRecheck'
import { withRecheckNote } from '@/lib/lineageFixSenders'
import { recipientNameOf } from '@/lib/lineageFaultNotice'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { logActivity } from '@/lib/activityLog'

// מצב תיק ושליחת מייל התיקון למשפחה אחת ("בדוק מצב תיקון"). משותף לשליחה הבודדת
// (app/api/admin/lineage-fix-status) ולשליחה לכולם (…/bulk): אותו נוסח, אותו קישור ואותה רישום ביומן.

export const FIX_LINK_DAYS = 30
export const siteBase = () =>
  (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')

export async function fixStatus(db: SupabaseClient, id: string) {
  const r = await loadLineageFault(db, id)
  if (!r.ok) return r
  const sub = latestLinkSubmission(r.suggestions)
  const check = sub ? checkLinkChain(sub.chain, r.refRows, r.approved) : null
  const plan = planRecheck(r.ben.eligibility_status, sub, check)
  return {
    ...r, sub, check, plan,
    // בלי תיקון מהקישור — הנוסח לפי מה שרשום בעץ (כמו "מה התקלה")
    replyText: sub ? linkReplyText(sub, check) : r.explanation.replyText,
  }
}
type FixStatus = Extract<Awaited<ReturnType<typeof fixStatus>>, { ok: true }>

/** המייל כפי שיישלח (קישור לדוגמה אם אין קישור אמיתי), בלי שום כתיבה. */
export function previewFixMail(s: FixStatus, sender: string, link = `${siteBase()}/lineage-review/<קישור-אישי>`) {
  const recipientName = recipientNameOf(s.ben as never)
  return { recipientName, ...fixStatusEmail({ recipientName, text: withRecheckNote(s.replyText, sender), link, contact: sender }) }
}

export type FixSendResult =
  | { ok: true; to: string; recipientName: string; subject: string; html: string; sender: string; expiresAt: string }
  | { ok: false; error: string; status: number }

/** יוצר קישור תיקון חדש, שולח, מעדכן lineage_link_sent_at ורושם ביומן. */
export async function sendFixMail(db: SupabaseClient, userId: string, id: string, sender: string, s: FixStatus): Promise<FixSendResult> {
  const to = (s.ben.email ?? '').trim()
  if (!to) return { ok: false, error: 'אין כתובת מייל בתיק. יש להעתיק את הנוסח ולשלוח בדרך אחרת.', status: 400 }
  const recipientName = recipientNameOf(s.ben as never)
  const token = randomBytes(16).toString('base64url')
  const expiresAt = new Date(Date.now() + FIX_LINK_DAYS * 86400_000).toISOString()
  const { error: invErr } = await db.from('lineage_share_invites').insert({
    token, root_node_id: s.ben.lineage_node_id, beneficiary_id: id, mode: 'order', expires_at: expiresAt,
    recipient_name: recipientName, recipient_email: to, created_by: userId,
  })
  if (invErr) return { ok: false, error: 'יצירת קישור התיקון נכשלה', status: 500 }

  const mail = previewFixMail(s, sender, `${siteBase()}/lineage-review/${token}`)
  let res: { ok: boolean; error?: string }
  try {
    res = await deliverMail(to, mail.subject, mail.html, [], {
      ...mailFor('igud'), fromEmail: sender, replyTo: sender, transactional: true,
    })
  } catch (e) {
    res = { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
  if (!res.ok) return { ok: false, error: `השליחה נכשלה: ${res.error ?? ''}`.trim(), status: 502 }

  await db.from('beneficiaries').update({ lineage_link_sent_at: new Date().toISOString() }).eq('id', id)
  await logActivity(db, {
    userId, action: 'lineage_fix_status_emailed', entityType: 'beneficiary', entityId: id,
    details: { email: to, sender, failedGeneration: s.check?.failedGeneration ?? s.explanation.failedGeneration },
  }).catch(() => {})
  return { ok: true, to, recipientName, subject: mail.subject, html: mail.html, sender, expiresAt }
}
