import type { SupabaseClient } from '@supabase/supabase-js'
import { deliverMail, type MailAttachment } from './sendMail'
import { AID_DEPT_EMAIL } from './departments'
import { greetByStatus, aidApplicantMessageEmail, AID_FROM } from './emailTemplates'
import { getOrCreateReplyToken } from './publicToken'

// ─────────────────────────────────────────────────────────────────────────────
// שרשור "מגיש הבקשה" בכרטסת של מחלקת סיוע.
//
//   מזכיר כותב בכרטסת → מייל מעוצב מ-help@ למבקש → נרשם ב-aid_messages (channel=applicant)
//   המבקש משיב → נקלט ב-resend-inbound → נוסף לשרשור, עם הקבצים שצירף
//
// 🔴 13.12.2026 (החלטת המשתמש): ההתכתבות עם המבקש יוצאת מ-help@ בלבד, דרך Resend,
// והמיילים מעוצבים בשם "מחלקת סיוע - היכל החתם סופר". כתובת התשובה הייחודית
// help+a<token>@ (קידומת a, כמו קודם; גם office+a<token>@ הישנה ממשיכה להיקלט).
//
// הכרטסת יכולה להיות בקשת סיוע (financial_aid_requests) או בקשת אלמנה
// קיימת (widow_requests); aid_messages מפריד ביניהן לפי source_table.
// השרשור מול המנהל נמצא ב-lib/aidDecisionReply (channel=manager).
// ─────────────────────────────────────────────────────────────────────────────

export type AidSource = 'financial_aid_requests' | 'widow_requests'
export const AID_SOURCES: AidSource[] = ['financial_aid_requests', 'widow_requests']
export const isAidSource = (v: string): v is AidSource => (AID_SOURCES as string[]).includes(v)

const INBOUND_DOMAIN = 'chasamsofer.info'
const INQUIRY_SUBJECT = 'בנוגע לבקשתכם - מחלקת סיוע, היכל החתם סופר'
const REPLY_LOCAL = (AID_DEPT_EMAIL.split('@')[0] || 'help').replace(/\+.*$/, '')

/** קובץ שמור (בהודעה נכנסת או יוצאת), כפי שנשמר ב-aid_messages.attachments */
export interface AidStoredFile { filename: string; mimeType?: string; url: string; size?: number }

interface Requester {
  email: string
  familyName?: string | null
  name?: string | null
  maritalStatus?: string | null
}

/** כתובת המבקש: מייל שהוזן בטופס, ובהיעדרו מייל הצאצא הרשום. */
export async function loadRequester(db: SupabaseClient, source: AidSource, id: string): Promise<Requester | null> {
  const benSel = 'beneficiary:beneficiaries(family_name, full_name, spouse_name, marital_status, email)'
  type Ben = { family_name?: string | null; full_name?: string | null; spouse_name?: string | null; marital_status?: string | null; email?: string | null }
  const pickBen = (b: unknown): Ben | null => (Array.isArray(b) ? b[0] : b) as Ben | null

  if (source === 'financial_aid_requests') {
    const { data } = await db.from(source)
      .select(`id, applicant_name, applicant_email, ${benSel}`).eq('id', id).maybeSingle()
    if (!data) return null
    const row = data as unknown as { applicant_name?: string | null; applicant_email?: string | null; beneficiary?: unknown }
    const ben = pickBen(row.beneficiary)
    const email = (row.applicant_email || ben?.email || '').trim()
    return { email, familyName: ben?.family_name, name: row.applicant_name || ben?.spouse_name || ben?.full_name, maritalStatus: ben?.marital_status }
  }
  const { data } = await db.from(source).select(`id, ${benSel}`).eq('id', id).maybeSingle()
  if (!data) return null
  const ben = pickBen((data as unknown as { beneficiary?: unknown }).beneficiary)
  return { email: (ben?.email ?? '').trim(), familyName: ben?.family_name, name: ben?.spouse_name || ben?.full_name, maritalStatus: ben?.marital_status }
}

interface PriorMessage { message_id?: string | null; references_chain?: string | null }

async function loadPrior(db: SupabaseClient, source: AidSource, id: string): Promise<PriorMessage[]> {
  const { data } = await db.from('aid_messages')
    .select('message_id, references_chain, created_at')
    .eq('source_table', source).eq('request_id', id).eq('channel', 'applicant')
    .order('created_at', { ascending: true })
  return (data ?? []) as PriorMessage[]
}

/** כותרות השרשור מול המבקש: כתובת תשובה ייחודית, נושא ו-In-Reply-To/References. */
export async function applicantThread(db: SupabaseClient, source: AidSource, id: string): Promise<{
  replyTo: string; subject: string; inReplyTo: string; references: string
} | null> {
  const token = await getOrCreateReplyToken(db, 'a', id, source)
  if (!token) return null
  const prior = await loadPrior(db, source, id)
  const anchor = `<aid-${id}@${INBOUND_DOMAIN}>`
  const last = [...prior].reverse().find(m => m.message_id)
  return {
    replyTo: `${REPLY_LOCAL}+a${token}@${INBOUND_DOMAIN}`,
    subject: prior.length ? `Re: ${INQUIRY_SUBJECT}` : INQUIRY_SUBJECT,
    // ללא Message-ID של המבקש (Google dual-delivery אוכל כותרות): עוגן קבוע לתיק.
    inReplyTo: last?.message_id || anchor,
    references: last?.message_id ? [last.references_chain, last.message_id].filter(Boolean).join(' ').trim() : anchor,
  }
}

const fromOpts = { fromEmail: AID_DEPT_EMAIL, fromName: AID_FROM, department: 'aid', gmailPriority: 'never' as const, expectsReply: true }

/** שולח הודעה מעוצבת למבקש מ-help@ ורושם אותה בשרשור. בקשה חדשה עוברת ל"בבירור". */
export async function sendAidInquiry(
  db: SupabaseClient,
  source: AidSource,
  id: string,
  body: string,
  sender: { id: string; name: string },
  files?: { mail: MailAttachment[]; stored: AidStoredFile[] },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const text = body.trim()
  if (!text) return { ok: false, error: 'ההודעה ריקה' }

  const req = await loadRequester(db, source, id)
  if (!req) return { ok: false, error: 'הכרטסת לא נמצאה' }
  if (!req.email) return { ok: false, error: 'למבקש אין כתובת מייל' }

  const thread = await applicantThread(db, source, id)
  if (!thread) return { ok: false, error: 'הנפקת מזהה המענה נכשלה' }

  const html = aidApplicantMessageEmail({ greeting: greetByStatus(req.familyName, req.name, req.maritalStatus), text })
  const sent = await deliverMail(req.email, thread.subject, html, files?.mail.length ? files.mail : undefined, {
    ...fromOpts, replyTo: thread.replyTo, inReplyTo: thread.inReplyTo, references: thread.references, sentBy: sender.name,
  })
  if (!sent.ok) return { ok: false, error: 'שליחת המייל נכשלה' }

  await db.from('aid_messages').insert({
    source_table: source, request_id: id, channel: 'applicant', direction: 'staff', body: text,
    sender_id: sender.id, sender_name: sender.name, is_read: true,
    attachments: files?.stored.length ? files.stored : null,
  })

  // בקשה חדשה שנשלחה לה הודעה עוברת ל"בבירור" (רק מסטטוס ממתין)
  if (source === 'financial_aid_requests') {
    await db.from(source).update({ status: 'inquiry', updated_at: new Date().toISOString() }).eq('id', id).in('status', ['pending', 'deep_review'])
  }
  return { ok: true }
}

/**
 * מייל ההחלטה הסופית (אישור/דחייה) למבקש: יוצא מ-help@ עם כתובת התשובה של
 * השרשור, ונרשם בלשונית "מגיש הבקשה" כדי שכל ההתכתבות תהיה במקום אחד.
 */
export async function sendAidApplicantFinal(
  db: SupabaseClient,
  id: string,
  to: string,
  mail: { subject: string; html: string },
  summary: string,
  senderId?: string | null,
): Promise<boolean> {
  const thread = await applicantThread(db, 'financial_aid_requests', id)
  const sent = await deliverMail(to, mail.subject, mail.html, undefined, {
    ...fromOpts,
    ...(thread ? { replyTo: thread.replyTo, inReplyTo: thread.inReplyTo, references: thread.references } : { replyTo: AID_DEPT_EMAIL }),
  })
  if (!sent.ok) return false
  await db.from('aid_messages').insert({
    source_table: 'financial_aid_requests', request_id: id, channel: 'applicant', direction: 'staff',
    body: summary, sender_id: senderId ?? null, sender_name: AID_FROM, is_read: true,
  })
  return true
}

/** קליטת תשובת המבקש. מחזיר false כשלא נקלטה. התשובה מחזירה את הבקשה ל"ממתין". */
export async function handleAidInquiryReply(
  db: SupabaseClient,
  source: AidSource,
  id: string,
  body: string,
  meta?: { messageId?: string | null; references?: string | null; senderName?: string | null; attachments?: AidStoredFile[] },
): Promise<boolean> {
  const files = (meta?.attachments ?? []).filter(f => f.url)
  const text = (body ?? '').trim() || (files.length ? '(צורפו קבצים)' : '')
  if (!text) return false
  const { error } = await db.from('aid_messages').insert({
    source_table: source, request_id: id, channel: 'applicant', direction: 'applicant', body: text,
    sender_name: meta?.senderName ?? null,
    message_id: meta?.messageId ?? null,
    references_chain: meta?.references ?? null,
    attachment_url: files[0]?.url ?? null,
    attachment_name: files[0]?.filename ?? null,
    attachments: files.length ? files : null,
    is_read: false,
  })
  if (error) { console.error('[aid-inquiry] שמירת תשובת המבקש נכשלה:', error.message); return false }
  if (source === 'financial_aid_requests') {
    await db.from(source).update({ status: 'pending', updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'inquiry')
  }
  return true
}

/**
 * גיבוי כשאין טוקן: בקשה פתוחה לפי מייל השולח.
 * anyOpen — מייל חדש שנשלח ישירות ל-help@: כל בקשה שעוד לא הוכרעה, לא רק "בבירור".
 */
export async function findAidRequestBySender(db: SupabaseClient, senderEmail: string, anyOpen = false): Promise<{ source: AidSource; id: string } | null> {
  const e = senderEmail.trim().toLowerCase()
  if (!e) return null
  let q = db.from('financial_aid_requests').select('id').ilike('applicant_email', e)
  q = anyOpen ? q.not('status', 'in', '(approved,rejected)') : q.eq('status', 'inquiry')
  const { data } = await q.order('updated_at', { ascending: false }).limit(1).maybeSingle()
  return data ? { source: 'financial_aid_requests', id: String(data.id) } : null
}

/** האם הכתובת היא תיבת מחלקת סיוע (help@), כולל הוספה מסוג +token */
export function isAidMailbox(addr: string): boolean {
  const m = String(addr ?? '').toLowerCase().match(/([a-z0-9._-]+)(?:\+[^@\s]*)?@([a-z0-9.-]+)/)
  return !!m && `${m[1]}@${m[2]}` === AID_DEPT_EMAIL.toLowerCase()
}
