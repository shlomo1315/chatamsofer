import type { SupabaseClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { KVITEL_LEGACY_MAILBOX, MANUAL_REVIEW_NOTE } from '@/lib/kvitelEmail'
import {
  auditKvitelMails, itemRecipients, needsFullFetch, recipientsFromReceivingGet,
  type AuditResendItem, type AuditStoredMail, type AuditSummary,
} from '@/lib/kvitelResendAudit'

// הרצת האודיט של מיילי k@ מול Resend והמסד. קריאה בלבד. משותף למסך (/api/admin/kvitel/resend-audit)
// ולדוח המספרים לבדיקה מרחוק (/api/status/kvitel-mail).

type Item = AuditResendItem & { from?: string | null }
type Stored = AuditStoredMail & { from_email: string | null; subject: string | null; attachments: { filename?: string | null; mimeType?: string | null }[] | null }
type Request = { source_ref: string; status: string; note: string | null }

export interface AuditRun {
  fetchedFromResend: number
  fullFetched: number
  fullFetchFailed: number
  summary: AuditSummary
  /** מיילים שנשמרו בלי בקשה כי אותו תוכן מאותו שולח כבר נקלט */
  duplicates: number
  requestsByStatus: Record<string, number>
  manualReview: number
  /** מיילים שעברו דרך התיבה הישנה */
  viaLegacyMailbox: number
  /** מיילים עם קובץ eml מצורף, שהמערכת לא קוראת */
  withEmlAttachment: number
}

const isEml = (a: { filename?: string | null; mimeType?: string | null }) =>
  /\.eml$/i.test(a.filename ?? '') || (a.mimeType ?? '').toLowerCase() === 'message/rfc822'

export async function runKvitelResendAudit(db: SupabaseClient, key: string, since?: Date): Promise<AuditRun | { error: string }> {
  const resend = new Resend(key)
  const items: Item[] = []
  let after: string | undefined
  for (let page = 0; page < 200; page++) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const opts: any = { limit: 100 }
    if (after) opts.after = after
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res: any = await (resend.emails as any).receiving.list(opts).catch((e: unknown) => ({ error: String(e) }))
    if (res?.error) return { error: `שליפה מ-Resend נכשלה: ${JSON.stringify(res.error)}` }
    const payload = res?.data ?? res
    const list: Item[] = payload?.data ?? []
    items.push(...(since ? list.filter(i => !i.created_at || new Date(i.created_at) >= since) : list))
    const oldest = list[list.length - 1]
    if (!payload?.has_more || !oldest?.id) break
    if (since && oldest.created_at && new Date(oldest.created_at) < since) break
    after = oldest.id
  }

  const ids = items.map(i => String(i.message_id ?? '')).filter(Boolean)
  const stored: Stored[] = []
  const requests: Request[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const [a, b] = await Promise.all([
      db.from('inbound_emails').select('message_id, department, to_email, from_email, subject, attachments').in('message_id', chunk),
      db.from('kvitel_requests').select('source_ref, status, note').eq('channel', 'email').in('source_ref', chunk),
    ])
    // ⚠️ כשל בשליפה חייב לעצור: בלעדיו כל המיילים היו נספרים בטעות כחסרים
    if (a.error || b.error) {
      console.error('[kvitel-audit] db failed:', a.error ?? b.error)
      return { error: 'שליפה מהמסד נכשלה' }
    }
    stored.push(...((a.data ?? []) as Stored[]))
    requests.push(...((b.data ?? []) as Request[]))
  }

  // הרשימה של Resend מחזירה רק copy@. הנמען המקורי (k@) נמצא רק בשליפה המלאה, אז שולפים אותה רק למועמדים.
  const storedBy = new Map(stored.filter(s => s.message_id).map(s => [s.message_id as string, s]))
  const candidates = items.filter(it => needsFullFetch(it, storedBy.get(String(it.message_id ?? ''))))
  let cursor = 0, fullFetchFailed = 0
  const worker = async () => {
    while (cursor < candidates.length) {
      const it = candidates[cursor++]
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const got: any = await (resend.emails as any).receiving.get(it.id)
        if (got?.error) { fullFetchFailed++; continue }
        const rec = recipientsFromReceivingGet(got)
        if (rec.length) it.received_for = rec
      } catch { fullFetchFailed++ }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))

  const reqBy = new Map(requests.map(r => [r.source_ref, r]))
  const summary = auditKvitelMails(items, stored, reqBy.keys())
  // כל מיילי הקוויטל שנספרו: מה שנקלט, ומה שחסר
  const missing = new Set(summary.rows.map(r => r.id))
  const kvitel = items.filter(i => missing.has(i.id) || reqBy.has(String(i.message_id ?? '').trim()))

  const requestsByStatus: Record<string, number> = {}
  let manualReview = 0, viaLegacyMailbox = 0, withEmlAttachment = 0
  for (const it of kvitel) {
    const mid = String(it.message_id ?? '').trim()
    const req = reqBy.get(mid), st = storedBy.get(mid)
    if (req) {
      requestsByStatus[req.status] = (requestsByStatus[req.status] ?? 0) + 1
      if (req.status === 'review' && req.note?.includes(MANUAL_REVIEW_NOTE)) manualReview++
    }
    const from = (st?.from_email ?? it.from ?? '').toLowerCase()
    if (from.includes(KVITEL_LEGACY_MAILBOX) || itemRecipients(it).includes(KVITEL_LEGACY_MAILBOX)) viaLegacyMailbox++
    if (st?.attachments?.some?.(isEml)) withEmlAttachment++
  }

  const noRequest = summary.rows.filter(r => r.reason === 'stored-no-request').map(r => r.messageId)
  const duplicates = await countDuplicates(db, noRequest)
  if (duplicates === null) return { error: 'שליפה מהמסד נכשלה' }

  return {
    fetchedFromResend: items.length, fullFetched: candidates.length, fullFetchFailed, summary,
    duplicates, requestsByStatus, manualReview, viaLegacyMailbox, withEmlAttachment,
  }
}

const DUP_CHECK_CAP = 100

// מייל בלי בקשה שיש לו תאום (אותו שולח, נושא ותוכן) שכבר נקלט: זו כפילות שנמנעה, ולא מייל שאבד.
async function countDuplicates(db: SupabaseClient, messageIds: string[]): Promise<number | null> {
  let n = 0
  for (const mid of messageIds.slice(0, DUP_CHECK_CAP)) {
    const { data: m, error } = await db.from('inbound_emails').select('from_email, subject, plain_text').eq('message_id', mid).maybeSingle()
    if (error) return null
    if (!m?.from_email || !m.plain_text?.trim()) continue
    const { data: twins, error: e2 } = await db.from('inbound_emails').select('message_id, subject, plain_text')
      .eq('from_email', m.from_email).neq('message_id', mid).order('received_at', { ascending: false }).limit(200)
    if (e2) return null
    const refs = (twins ?? []).filter(t => t.message_id && t.subject === m.subject && t.plain_text === m.plain_text).map(t => t.message_id as string)
    if (!refs.length) continue
    const { count, error: e3 } = await db.from('kvitel_requests').select('id', { count: 'exact', head: true })
      .eq('channel', 'email').in('source_ref', refs)
    if (e3) return null
    if (count) n++
  }
  return n
}
