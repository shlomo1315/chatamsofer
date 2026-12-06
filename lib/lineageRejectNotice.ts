// ─────────────────────────────────────────────────────────────────────────────
// הודעה במייל למשפחות שנדחו בגלל דחיית דור בעץ הדורות החדש (06.12, שלמה):
// "לא קיים כזה דור בצאצאי החתם סופר" + הסיבה שהצוות כתב.
//
// • נשלח פעם אחת לכל משפחה: מי שכבר קיבל (activity_log, NOTICE_ACTION) מדולג,
//   וכתובת שחוזרת בכמה כרטסות באותה שליחה — פעם אחת.
// • רק מי שעדיין נדחה ובעל מייל תקין.
// • רץ ברקע (sendLineageRejectedNoticesInBackground): הדחייה לא מחכה למיילים.
// ⚠️ לא נשלח למפרע: רק מדחיות שנעשו מכאן והלאה.
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { deliverMail } from './sendMail'
import { mailFor } from './departments'
import { lineageRejectedEmail } from './emailTemplates'
import { ensureEmailTexts } from './emailTextsStore'
import { recipientNameOf } from './lineageFaultNotice'
import { logActivity } from './activityLog'

export const REJECT_NOTICE_ACTION = 'lineage_rejected_notice_sent'
const CHUNK = 200

// תווי כיווניות ותווים בלתי נראים מהדבקה (ראו invisible-chars-emails).
const cleanEmail = (s: string | null | undefined) => (s ?? '').replace(/[​-‏‪-‮⁦-⁩﻿\s]/g, '').toLowerCase()
const isValidEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

export interface NoticeBen {
  id: string
  email: string | null
  eligibility_status: string | null
  full_name: string | null
  family_name?: string | null
  spouse_name?: string | null
  marital_status?: string | null
}

export interface NoticeTarget { id: string; email: string; name: string }

/** למי לשלוח. alreadySent = מזהי כרטסות שכבר קיבלו את ההודעה. */
export function pickRejectNoticeTargets(bens: NoticeBen[], alreadySent: Set<string>) {
  const send: NoticeTarget[] = []
  const skipped: { id: string; reason: string }[] = []
  const seenBen = new Set<string>(), seenMail = new Set<string>()
  for (const b of bens) {
    if (seenBen.has(b.id)) continue
    seenBen.add(b.id)
    if (b.eligibility_status !== 'rejected') { skipped.push({ id: b.id, reason: 'לא במצב נדחה' }); continue }
    if (alreadySent.has(b.id)) { skipped.push({ id: b.id, reason: 'כבר נשלח' }); continue }
    const email = cleanEmail(b.email)
    if (!isValidEmail(email)) { skipped.push({ id: b.id, reason: 'אין מייל תקין' }); continue }
    if (seenMail.has(email)) { skipped.push({ id: b.id, reason: 'אותו מייל כבר בשליחה' }); continue }
    seenMail.add(email)
    send.push({ id: b.id, email, name: recipientNameOf(b) })
  }
  return { send, skipped }
}

export interface NoticeResult { sent: number; failed: number; skipped: number }

export async function sendLineageRejectedNotices(
  db: SupabaseClient, beneficiaryIds: string[], reason: string,
  opts: { userId?: string | null; source: string },
): Promise<NoticeResult> {
  const ids = [...new Set(beneficiaryIds.filter(Boolean))]
  if (!ids.length) return { sent: 0, failed: 0, skipped: 0 }

  const bens: NoticeBen[] = []
  const sentBefore = new Set<string>()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK)
    const [b, s] = await Promise.all([
      db.from('beneficiaries').select('id, email, eligibility_status, full_name, family_name, spouse_name, marital_status').in('id', part),
      db.from('activity_log').select('entity_id').eq('action', REJECT_NOTICE_ACTION).in('entity_id', part),
    ])
    // ⚠️ בלי לדעת מי כבר קיבל — לא שולחים (עדיף מייל חסר ממייל כפול).
    if (b.error || s.error) throw new Error(b.error?.message ?? s.error?.message)
    bens.push(...((b.data ?? []) as NoticeBen[]))
    for (const r of (s.data ?? []) as { entity_id: string | null }[]) if (r.entity_id) sentBefore.add(r.entity_id)
  }

  const plan = pickRejectNoticeTargets(bens, sentBefore)
  if (!plan.send.length) return { sent: 0, failed: 0, skipped: plan.skipped.length }

  await ensureEmailTexts()
  let sent = 0, failed = 0
  for (const t of plan.send) {
    const mail = lineageRejectedEmail({ recipientName: t.name, reason })
    try {
      const r = await deliverMail(t.email, mail.subject, mail.html, [], { ...mailFor('igud'), transactional: true })
      if (!r.ok) throw new Error(r.error ?? 'השליחה נכשלה')
      sent++
      await logActivity(db, {
        userId: opts.userId ?? null, action: REJECT_NOTICE_ACTION, entityType: 'beneficiary', entityId: t.id,
        details: { email: t.email, reason, source: opts.source },
      })
    } catch (e) {
      failed++
      console.error('[lineage-reject-notice]', t.id, e instanceof Error ? e.message : e)
    }
  }
  return { sent, failed, skipped: plan.skipped.length }
}

/** בלי לעכב את תשובת הדחייה. */
export function sendLineageRejectedNoticesInBackground(
  db: SupabaseClient, beneficiaryIds: string[], reason: string, opts: { userId?: string | null; source: string },
): void {
  if (!beneficiaryIds.length) return
  void sendLineageRejectedNotices(db, beneficiaryIds, reason, opts)
    .then(r => console.log(`[lineage-reject-notice] ${opts.source}: נשלחו ${r.sent}, נכשלו ${r.failed}, דולגו ${r.skipped}`))
    .catch(e => console.error('[lineage-reject-notice]', e instanceof Error ? e.message : e))
}
