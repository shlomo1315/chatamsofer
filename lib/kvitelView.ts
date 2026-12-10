import type { KvitelRequestRow } from '@/lib/kvitelQuery'
import type { KvitelStatus } from '@/lib/kvitel'

// עזרים לתצוגת מסך הקוויטלאך: סיבת בדיקה, תאריך עברי, ספירת סטטוסים ופענוח "הנתונים הגולמיים".

// למה הבקשה ממתינה לבדיקה, במילים קצרות. null כשהכול תקין.
export function reviewReason(r: Pick<KvitelRequestRow, 'contact_name' | 'contact_phone' | 'contact_email' | 'kvitel_request_lines'>): string | null {
  const ls = r.kvitel_request_lines
  if (!ls.length) return 'לא נקלטו שמות'
  if (ls.some(l => !l.name?.trim() || !l.parent_name?.trim())) return 'שם חסר'
  const flagged = ls.find(l => l.flagged)
  if (flagged) return flagged.flag_reason || 'שורה לבדיקה'
  if (!r.contact_name?.trim() && !r.contact_phone && !r.contact_email) return 'מגיש לא ידוע'
  return null
}

// שורה שחסר בה שם או שם האם.
export const lineMissing = (l: { name: string; parent_name: string }) => !l.name?.trim() || !l.parent_name?.trim()

const hebrewFmt = new Intl.DateTimeFormat('he-IL-u-ca-hebrew', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'long' })
// "כ״ה חשוון" — היום והחודש העברי לפי שעון ישראל. ריק כשהתאריך לא תקין.
export function hebrewDay(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(d.getTime())) return ''
  const m = /^(\d+) ב?(.+)$/.exec(hebrewFmt.format(d))
  return m ? `${gematria(Number(m[1]))} ${m[2]}` : ''
}

// מספר היום באותיות: 25 → כ״ה, 15 → ט״ו, 30 → ל׳
function gematria(n: number): string {
  const tens = ['', 'י', 'כ', 'ל']
  const ones = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט']
  const s = n === 15 ? 'טו' : n === 16 ? 'טז' : tens[Math.floor(n / 10)] + ones[n % 10]
  return s.length > 1 ? `${s.slice(0, -1)}״${s.slice(-1)}` : `${s}׳`
}

export type StatusCounts = Record<KvitelStatus | 'all', number>
// בקשה "לבדיקה" מוצגת במסך כ"לא נשלח" עם needsReview — היא נספרת גם ב"לא נשלח" וגם ב"לבדיקה"
export function countByStatus(rows: Pick<KvitelRequestRow, 'status' | 'needsReview'>[]): StatusCounts {
  const c: StatusCounts = { all: rows.length, review: 0, pending: 0, done: 0, cancelled: 0 }
  for (const r of rows) {
    c[r.status] += 1
    if (r.needsReview && r.status !== 'review') c.review += 1
  }
  return c
}

export const needsApproval = (r: Pick<KvitelRequestRow, 'status' | 'needsReview'>) => r.status === 'review' || !!r.needsReview

// אישור (לרבות קבוצתי): רק מה שמחכה לבדיקה. ⚠️ נשלחו ובוטלו לא חוזרים ל"לא נשלח" גם כשיש עליהן סימון בדיקה.
export function bulkApproval<R extends Pick<KvitelRequestRow, 'status' | 'needsReview'>>(rows: R[]): { todo: R[]; skipped: number } {
  const todo = rows.filter(r => needsApproval(r) && r.status !== 'done' && r.status !== 'cancelled')
  return { todo, skipped: rows.length - todo.length }
}

// הסבר ליד "ייצוא לקוויטל" כשהוא נעול. null — פתוח, או שבוע קודם (שם יש כבר שורת הסבר משלו).
export function exportLockReason(o: { canEdit: boolean; loaded: boolean; isCurrent: boolean; fileCount: number; reviewCount: number }): string | null {
  if (!o.canEdit) return 'אין לך הרשאה לייצא.'
  if (!o.loaded || !o.isCurrent || o.fileCount > 0) return null
  return o.reviewCount > 0
    ? `הכפתור ייפתח אחרי שתאשרו בקשות: כרגע ${o.reviewCount} בקשות מחכות לבדיקה, ובקובץ נכללות רק בקשות מאושרות.`
    : 'אין השבוע בקשות מאושרות לייצוא.'
}

export const bulkApprovalMessage =(approved: number, skipped: number) =>
  (approved === 1 ? 'אושרה בקשה אחת' : `אושרו ${approved} בקשות`) + (skipped ? ` · ${skipped} דולגו (כבר מאושרות, נשלחו או בוטלו)` : '')

// הבקשה הבאה שמחכה לאישור אחרי id, לפי סדר התצוגה. אם אין אחריה, הראשונה שלפניה. null כשאין עוד.
export function nextToApprove<R extends Pick<KvitelRequestRow, 'id' | 'status' | 'needsReview'>>(rows: R[], id: string): string | null {
  const i = rows.findIndex(r => r.id === id)
  const after = rows.slice(i + 1).find(needsApproval)
  return (after ?? rows.slice(0, Math.max(i, 0)).find(needsApproval))?.id ?? null
}

// השורה אחרי אישור, כפי שתוצג מיד בלי לחכות לשרת
export const asApproved = <R extends KvitelRequestRow>(r: R): R => ({ ...r, status: 'pending', needsReview: false })

// סינון טבלת הבקשות בדפדפן: מקור (ערוץ), סוג בקשה, חיפוש חופשי, ואחריהם הסטטוס.
// ברירת המחדל היא "לא נשלח" — בקשה שסומנה "נשלח לציון" יוצאת מהתצוגה. "לבדיקה" = רק מה שמחכה לאישור.
export type KvitelTab = 'all' | 'review' | 'pending' | 'done' | 'cancelled'
export const KVITEL_DEFAULT_TAB: KvitelTab = 'pending'
export interface KvitelRowFilter { channel?: string; type?: string; q?: string; source?: string; recording?: boolean }

export function scopeKvitelRows<R extends Pick<KvitelRequestRow, 'channel' | 'contact_name' | 'contact_phone' | 'kvitel_request_lines'> & Partial<Pick<KvitelRequestRow, 'source' | 'recording_url'>>>(rows: R[], f: KvitelRowFilter): R[] {
  const needle = (f.q ?? '').trim().toLowerCase()
  return rows.filter(r => {
    if (f.channel && r.channel !== f.channel) return false
    if (f.source && r.source !== f.source) return false
    // "עם הקלטה": לפי קיום הקלטה בבקשה, גם אם אי אפשר להשמיע אותה כאן (הקלטות ישנות מטכנוליין)
    if (f.recording && !r.recording_url) return false
    if (f.type && !r.kvitel_request_lines.some(l => l.request_type === f.type)) return false
    if (!needle) return true
    const hay = [r.contact_name, r.contact_phone, ...r.kvitel_request_lines.flatMap(l => [l.name, l.parent_name])].join(' ').toLowerCase()
    return hay.includes(needle)
  })
}

// keep: בקשות שאושרו עכשיו מהשורה — נשארות בלשונית "לבדיקה" במקומן (צבועות כמאושרות) עד טעינה מחדש של הדף
export const byKvitelTab = <R extends Pick<KvitelRequestRow, 'id' | 'status' | 'needsReview'>>(rows: R[], tab: KvitelTab, keep?: ReadonlySet<string>): R[] =>
  tab === 'all' ? rows : tab === 'review' ? rows.filter(r => needsApproval(r) || !!keep?.has(r.id)) : rows.filter(r => r.status === tab)

// צבע הרקע של כל השורה, לפי הסטטוס במסד (ולכן נשמר גם אחרי רענון): מאושרת ("לא נשלח") או נשלחה לציון
export const kvitelRowTone = (r: Pick<KvitelRequestRow, 'status' | 'needsReview'>): 'approved' | 'sent' | null =>
  r.status === 'done' ? 'sent' : r.status === 'pending' && !r.needsReview ? 'approved' : null

// כפתורי השורה בטבלה ובכרטיסים במובייל. "מחיקה" = ביטול (עוברת ל"בוטלו" ואפשר לשחזר משם).
// approve: 'button' — כפתור אישור (רק בבקשה לבדיקה); 'approved' / 'sent' — תווית מצב במקום כפתור; null — כלום.
export type KvitelApproveState = 'button' | 'approved' | 'sent' | null
export function kvitelRowActions(r: Pick<KvitelRequestRow, 'status' | 'needsReview'>, canEdit: boolean) {
  const approve: KvitelApproveState = !canEdit || r.status === 'cancelled' ? null
    : r.needsReview || r.status === 'review' ? 'button' : r.status === 'done' ? 'sent' : 'approved'
  return { approve, edit: canEdit, remove: canEdit && r.status !== 'cancelled' }
}

// שינוי סטטוס של בקשות (אישור, מחיקה, שחזור). מחזיר את מספר הבקשות שעודכנו, או שגיאה ברורה — אף פעם לא נכשל בשקט.
export async function patchKvitelStatus(ids: string[], status: KvitelStatus, fetcher: typeof fetch = fetch): Promise<{ updated: number } | { error: string }> {
  try {
    const res = await fetcher('/api/admin/kvitel/requests', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, status }),
    })
    const data = await res.json().catch(() => ({})) as { error?: string; updated?: number }
    if (!res.ok) return { error: data.error || (res.status === 403 ? 'אין לך הרשאה לעדכן בקשות' : `העדכון נכשל (${res.status})`) }
    if (!data.updated) return { error: 'הבקשה לא עודכנה — ייתכן שנמחקה. רעננו את הרשימה' }
    return { updated: data.updated }
  } catch {
    return { error: 'העדכון נכשל: אין חיבור לשרת' }
  }
}

// raw_text נשמר כשורות "שדה: ערך" (הגשת נדרים). טקסט חופשי בלי נקודתיים לא נחשב שדות.
export function parseRawFields(raw: string | null | undefined): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = []
  for (const line of (raw ?? '').split(/\r?\n/)) {
    const m = /^\s*([^:\n]{1,40}):\s*(.*)$/.exec(line)
    if (m && m[2].trim()) out.push({ key: m[1].trim(), value: m[2].trim() })
  }
  return out
}

// הבקשות להדפסת "קוויטלאך חדשים": רק ממתינות לשליחה ועם שמות. אלה גם המזהים שיסומנו "נשלח לציון".
export function pendingForPrint(rows: KvitelRequestRow[]): KvitelRequestRow[] {
  // needsReview: "לבדיקה" שמוצגת בלשונית לא-נשלח. לא נכנסת לקובץ ולכן גם לא מסומנת "נשלח לציון".
  return rows.filter(r => r.status === 'pending' && !r.needsReview && r.kvitel_request_lines.length > 0)
}

export const MAX_TRANSCRIPT = 4000

/** תמלול ידני של הקלטה: מנקה רווחים, מגביל אורך. null = לא תקין. */
export function cleanTranscript(v: unknown): string | null | undefined {
  if (v === null || v === undefined) return undefined
  if (typeof v !== 'string') return undefined
  const t = v.replace(/\r\n/g, '\n').trim()
  return t.length > MAX_TRANSCRIPT ? undefined : t || null
}

// בבקשת מייל raw_text הוא גוף המייל המקורי, ולכן התמלול נשמר אחריו תחת סימן ולא דורס אותו.
// בבקשת טלפון raw_text הוא התמלול עצמו.
export const TRANSCRIPT_MARK = '[תמלול ההקלטה]'

export function transcriptOf(raw: string | null | undefined, channel: string): string {
  const r = raw ?? ''
  if (channel !== 'email') return r
  const i = r.indexOf(TRANSCRIPT_MARK)
  return i < 0 ? '' : r.slice(i + TRANSCRIPT_MARK.length).trim()
}

export function withTranscript(raw: string | null | undefined, channel: string, text: string | null): string | null {
  if (channel !== 'email') return text
  const base = (raw ?? '').split(TRANSCRIPT_MARK)[0].trimEnd()
  if (!text) return base || null
  return base ? `${base}\n\n${TRANSCRIPT_MARK}\n${text}` : `${TRANSCRIPT_MARK}\n${text}`
}

// ── מסך השבוע: שורת סינון אחת (ערוץ · מצב אישור · חיפוש), עם מספרים של הקוויטל הנוכחי בלבד ──
// מצב אישור: מאושר (ממתין לקובץ, או שכבר נשלח), לא מאושר (מחכה לבדיקה), נמחק (בוטל).
// בלי מצב שנבחר: כל מה שלא נמחק.
export type KvitelWeekStatus = 'approved' | 'unapproved' | 'deleted'
export const KVITEL_WEEK_STATUSES: { key: KvitelWeekStatus; label: string }[] = [
  { key: 'approved', label: 'מאושר' }, { key: 'unapproved', label: 'לא מאושר' }, { key: 'deleted', label: 'נמחק' },
]
type WeekRow = Pick<KvitelRequestRow, 'id' | 'status' | 'needsReview'>
export const weekStatusOf = (r: Pick<KvitelRequestRow, 'status' | 'needsReview'>): KvitelWeekStatus =>
  r.status === 'cancelled' ? 'deleted' : needsApproval(r) ? 'unapproved' : 'approved'

// keep: בקשות שאושרו עכשיו מהשורה נשארות במקומן ב"לא מאושר" (צבועות כמאושרות) עד הטעינה הבאה
export function byWeekStatus<R extends WeekRow>(rows: R[], st: KvitelWeekStatus | '', keep?: ReadonlySet<string>): R[] {
  if (!st) return rows.filter(r => r.status !== 'cancelled')
  return rows.filter(r => weekStatusOf(r) === st || (st === 'unapproved' && r.status !== 'cancelled' && !!keep?.has(r.id)))
}

export function weekStatusCounts(rows: Pick<KvitelRequestRow, 'status' | 'needsReview'>[]): Record<KvitelWeekStatus | 'all', number> {
  const c = { all: 0, approved: 0, unapproved: 0, deleted: 0 }
  for (const r of rows) { const s = weekStatusOf(r); c[s] += 1; if (s !== 'deleted') c.all += 1 }
  return c
}

export function channelCounts(rows: Pick<KvitelRequestRow, 'channel'>[]): Record<string, number> {
  const c: Record<string, number> = { '': rows.length }
  for (const r of rows) c[r.channel] = (c[r.channel] ?? 0) + 1
  return c
}
