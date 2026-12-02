import { isKvitelMailbox } from '@/lib/kvitelEmail'

// אודיט מיילים ל-k@: מה Resend קיבל, מה נשמר ב-inbound_emails, ומה נקלט כבקשה, ולמה כל מייל חסר.
// לוגיקה טהורה (בלי רשת ובלי מסד), כדי שאפשר יהיה לבדוק אותה.

export interface AuditResendItem { id: string; message_id?: string | null; to?: unknown; received_for?: unknown; subject?: string | null; created_at?: string | null }
export interface AuditStoredMail { message_id: string | null; department: string | null; to_email: string | null }

export type AuditReason =
  | 'ok'               // נקלט כבקשה
  | 'not-stored'       // Resend קיבל, אבל המייל לא נשמר אצלנו (ה-webhook לא הגיע או נכשל)
  | 'stored-no-request' // נשמר, אבל לא נקלט כבקשה (נתיב הקוויטל לא זיהה אותו או לא מצא שם)

export interface AuditRow { id: string; messageId: string; subject: string; reason: AuditReason; viaCopyOnly: boolean }

export interface AuditSummary {
  total: number
  ok: number
  missing: number
  byReason: Record<AuditReason, number>
  copyOnly: number     // כמה הגיעו רק כ-copy@ (k@ המקורית אבדה בהעברה)
  rows: AuditRow[]     // רק החסרים
}

const emails = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v == null ? [] : [v])
    .map(x => String(x ?? '').toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/)?.[0] ?? '')
    .filter(Boolean)

/** הנמענים האמיתיים של פריט Resend: received_for קודם, ואז to. */
export const itemRecipients = (it: AuditResendItem): string[] => [...emails(it.received_for), ...emails(it.to)]

export const isCopyOnly = (recipients: string[]) =>
  recipients.length > 0 && recipients.every(r => r.startsWith('copy@'))

/** פריט הוא מייל k@ אם אחד הנמענים הוא k@/k+...@, או שהוא הגיע רק כ-copy@ (המקור אבד, ולכן נבדק גם לפי מה שנשמר). */
export function auditKvitelMails(
  items: AuditResendItem[], stored: AuditStoredMail[], requestRefs: Iterable<string>,
): AuditSummary {
  const storedBy = new Map(stored.filter(s => s.message_id).map(s => [s.message_id as string, s]))
  const have = new Set(requestRefs)
  const byReason: Record<AuditReason, number> = { ok: 0, 'not-stored': 0, 'stored-no-request': 0 }
  const rows: AuditRow[] = []
  let total = 0, copyOnly = 0
  for (const it of items) {
    const rec = itemRecipients(it)
    const copy = isCopyOnly(rec)
    const mid = String(it.message_id ?? '').trim()
    const st = storedBy.get(mid)
    // copy@ בלבד: אי אפשר לדעת מהרשימה שזה k@, ולכן נספר רק אם נשמר אצלנו בלי מחלקה ברורה
    const isK = isKvitelMailbox(rec) || (copy && (!st || !st.department || st.department === 'main'))
    if (!isK) continue
    total++
    if (copy) copyOnly++
    const reason: AuditReason = have.has(mid) ? 'ok' : st ? 'stored-no-request' : 'not-stored'
    byReason[reason]++
    if (reason !== 'ok') rows.push({ id: it.id, messageId: mid, subject: String(it.subject ?? ''), reason, viaCopyOnly: copy })
  }
  return { total, ok: byReason.ok, missing: total - byReason.ok, byReason, copyOnly, rows }
}

/** הנמענים המקוריים מתוך התשובה של receiving.get: שדה headers.to ושורות "for <...>" ב-Received. ברשימה (receiving.list) הם לא מופיעים. */
export function recipientsFromReceivingGet(got: unknown): string[] {
  const g = ((got as { data?: unknown })?.data ?? got) as { to?: unknown; headers?: Record<string, unknown> } | null
  const h = g?.headers ?? {}
  const received = Array.isArray(h.received) ? h.received.join('\n') : String(h.received ?? '')
  const forAddrs = [...received.matchAll(/for\s+<([^>]+)>/gi)].map(m => m[1])
  return [...new Set([...emails(h.to), ...forAddrs.flatMap(a => emails(a)), ...emails(g?.to)])]
}

/** מי צריך שליפה מלאה: copy@ בלבד, והמייל לא נשמר אצלנו או נשמר בלי מחלקה ברורה. */
export function needsFullFetch(it: AuditResendItem, st: AuditStoredMail | undefined): boolean {
  return isCopyOnly(itemRecipients(it)) && (!st || !st.department || st.department === 'main')
}
