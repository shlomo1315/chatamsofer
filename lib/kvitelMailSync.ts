import type { SupabaseClient } from '@supabase/supabase-js'
import { KVITEL_MAILBOX, detectKvitelEmail, isKvitelMailbox, isKvitelSubject, reingestKvitelEmail } from '@/lib/kvitelEmail'
import { audioAttachmentUrl, storedAttachmentTexts, unreadAttachments } from '@/lib/kvitelAttachments'
import { mailPlainText } from '@/lib/kvitelMailDecode'

// סנכרון מיילי קוויטל שנשמרו ב-inbound_emails אבל אין להם בקשה. משותף לכפתור הסנכרון באדמין
// (POST /api/admin/kvitel/mail-decode {all:true}) ולנתיב ההחלמה של ה-cron (/api/cron/kvitel-recover).

export const SYNC_BATCH = 5
const SYNC_SCAN = 200

export const MAIL_COLS = 'id, message_id, from_email, from_name, to_email, department, subject, plain_text, html, attachments, received_at'
export type MailRow = {
  id: string; message_id: string | null; from_email: string | null; from_name: string | null
  to_email: string | null; department?: string | null; subject: string | null; plain_text: string | null; html: string | null; received_at: string
  attachments?: { filename?: string | null; mimeType?: string | null; url?: string | null; size?: number | null }[] | null
}

// מייל בלי תיבה מזוהה (משרד ראשי או בלי מחלקה): k@ המקורית אולי אבדה בהעברה, ולכן מזהים גם לפי התוכן
// (כמו בקליטה החיה, ב-detectKvitelEmail), כדי שהסנכרון ימצא גם מיילים שנקלטו לפני התיקון.
export const isKvitelMail = (m: Pick<MailRow, 'to_email' | 'subject'> & Partial<MailRow>) =>
  !!detectKvitelEmail({
    recipients: [String(m.to_email ?? '')], subject: String(m.subject ?? ''), fromEmail: String(m.from_email ?? ''),
    isOrgAddr: () => false, text: mailPlainText(m.plain_text, m.html), unresolvedMailbox: !m.department || m.department === 'main',
  })

// הקבצים המצורפים (Word, PDF) נקראים מהדלי, כמו בקליטה החיה, וההקלטה נשמרת לבקשה
export const toMessage = async (db: SupabaseClient, m: MailRow) => {
  const files = Array.isArray(m.attachments) ? m.attachments : []
  const attachments = await storedAttachmentTexts(db, files)
  return {
    messageId: m.message_id as string, fromEmail: String(m.from_email ?? ''), fromName: m.from_name,
    subject: String(m.subject ?? ''), text: mailPlainText(m.plain_text, m.html),
    attachments,
    recordingUrl: audioAttachmentUrl(files),
    mailbox: isKvitelMailbox([String(m.to_email ?? '')]),
    viaContent: !isKvitelMailbox([String(m.to_email ?? '')]) && !isKvitelSubject(String(m.subject ?? '')),
    unreadFiles: unreadAttachments(files, attachments),
  }
}

// מנה אחת של סנכרון. מייל שכבר יש לו בקשה מדולג (בלי כפילות), וכשל במייל אחד לא עוצר את השאר.
export async function syncMails(db: SupabaseClient, before: string | null) {
  let q = db.from('inbound_emails').select(MAIL_COLS)
    .or(`to_email.ilike.${KVITEL_MAILBOX},to_email.ilike.k@%,to_email.ilike.k+%,subject.ilike.%ויטל%,subject.ilike.%kvit%,department.is.null,department.eq.main`)
    .not('message_id', 'is', null)
    .order('received_at', { ascending: false }).limit(SYNC_SCAN)
  if (before) q = q.lt('received_at', before)
  const { data, error } = await q
  if (error) { console.error('[kvitel-mail] sync list failed:', error); return { error: 'טעינת המיילים נכשלה' } }
  const mails = ((data ?? []) as MailRow[]).filter(isKvitelMail)

  const refs = mails.map(m => m.message_id as string)
  const { data: have } = refs.length
    ? await db.from('kvitel_requests').select('source_ref').eq('channel', 'email').in('source_ref', refs)
    : { data: [] }
  const taken = new Set((have ?? []).map((r: { source_ref: string }) => r.source_ref))

  const out = { created: 0, noNames: 0, failed: 0, skipped: 0, next: null as string | null, done: false }
  let tried = 0
  let last: string | null = null
  for (const m of mails) {
    if (tried >= SYNC_BATCH) break
    last = m.received_at
    if (taken.has(m.message_id as string)) { out.skipped++; continue }
    tried++
    try {
      const res = await reingestKvitelEmail(db, await toMessage(db, m))
      if (res.ok) { if (res.created) out.created++; else out.skipped++ }
      else if (res.noNames) out.noNames++
      else out.failed++
    } catch (e) {
      console.error('[kvitel-mail] sync mail failed:', m.id, e)
      out.failed++
    }
  }
  const scannedAll = !mails.length || last === mails[mails.length - 1].received_at
  out.done = scannedAll && (data?.length ?? 0) < SYNC_SCAN
  out.next = out.done ? null : (scannedAll ? (data as MailRow[])[data!.length - 1].received_at : last)
  return out
}
