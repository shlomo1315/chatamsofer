import { Resend } from 'resend'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from './apiAuth'
import { isBlockedForMail } from './jewishCalendar'
import { GILYONOT_FROM_EMAIL } from './gilyonot'

// ─────────────────────────────────────────────────────────────────────────────
// שומר הגיליון השבועי (18.12.2026, אחרי שגיליון ויגש נסגר כ"נשלח" עם 0 שנשלחו).
// רץ כל דקה, בנפרד מה-worker (lib/gilyonotSender.ts):
//  • גיליון שסומן "נשלח" ויש לו עדיין נמענים ממתינים ⇒ מוחזר לשליחה + מייל התראה.
//  • גיליון בשליחה בלי שום התקדמות 5 דקות ⇒ ניסיון חוזר (נעילה ישנה משוחררת,
//    ספירת נמענים חסרה מושלמת) + מייל התראה עם הסיבה (השגיאות האחרונות).
//  • פחות מ-50% מסירה חצי שעה אחרי תחילת השליחה ⇒ מייל התראה.
//  • שעה אחרי הסיום ⇒ דוח מסירה: כמה באמת הגיעו לתיבות (23.12 ויחי: "נשלח" ל-11,311, נמסרו 1,311).
//  • תקלה מערכתית ב-worker (קובץ, מסד) ⇒ מייל התראה מיד (reportGilyonotError).
// כל התראה נשלחת לכל היותר פעם בחצי שעה לאותו גיליון ואותה סיבה.
// ─────────────────────────────────────────────────────────────────────────────

export const STALL_MS = 5 * 60_000
const REALERT_MS = 30 * 60_000
/** "נשלח" עם ממתינים נבדק רק בגיליונות שהסתיימו ביומיים האחרונים */
const CLOSED_LOOKBACK_MS = 2 * 24 * 3600_000
const ALERTS_KEY = 'gilyonot_watchdog_alerts'
const LOCK_KEY = 771122335 // אותו מפתח כמו ה-worker (lib/gilyonotSender.ts)

export const ALERT_EMAILS = (process.env.GILYONOT_ALERT_EMAILS || '4363773@gmail.com,5700099@gmail.com')
  .split(',').map(s => s.trim()).filter(Boolean)

export interface WatchIssue {
  id: string
  parasha: string | null
  status: string
  started_at: string | null
  completed_at: string | null
  total_count: number | null
}
export interface WatchStats {
  pending: number
  sent: number
  failed: number
  lastSentAt: string | null
  /** אישורי מסירה מ-Resend. "נשלח" אומר רק ש-Resend קיבל את המייל */
  delivered?: number
}
export type Diagnosis = { kind: 'closed_early' | 'stalled'; reason: string } | null

/** ההחלטה עצמה, בלי מסד: מה לא תקין בגיליון הזה עכשיו. */
export function diagnose(issue: WatchIssue, stats: WatchStats, now: Date): Diagnosis {
  if (stats.pending <= 0) return null
  if (issue.status === 'sent') {
    return { kind: 'closed_early', reason: `הגיליון סומן "נשלח" אבל ${stats.pending.toLocaleString('he-IL')} נמענים עדיין לא קיבלו אותו` }
  }
  if (issue.status !== 'sending') return null
  const last = Math.max(
    stats.lastSentAt ? Date.parse(stats.lastSentAt) : 0,
    issue.started_at ? Date.parse(issue.started_at) : 0,
  )
  if (now.getTime() - last < STALL_MS) return null
  const mins = Math.round((now.getTime() - last) / 60_000)
  return { kind: 'stalled', reason: `השליחה עומדת ${mins} דקות בלי שאף מייל יצא (${stats.pending.toLocaleString('he-IL')} ממתינים)` }
}

export const LOW_AFTER_MS = 30 * 60_000
export const REPORT_AFTER_MS = 60 * 60_000
const REPORT_ONCE_MS = 3 * 24 * 3600_000 // יותר מ-CLOSED_LOOKBACK_MS: דוח אחד לכל שליחה
const MIN_FOR_RATE = 100

export type DeliveryCheck = { kind: 'low_midway' | 'report_ok' | 'report_low'; rate: number } | null

/** כמה הגיעו בפועל, מתוך מה ש-Resend קיבל. בגיליונות תקינים המסירה היא 86%–96%. */
export function checkDelivery(issue: WatchIssue, stats: WatchStats, now: Date): DeliveryCheck {
  const out = stats.sent + stats.failed
  if (!out) return null
  const rate = (stats.delivered ?? 0) / out
  const age = (iso: string | null) => iso ? now.getTime() - Date.parse(iso) : 0
  if (issue.status === 'sending') {
    return out >= MIN_FOR_RATE && age(issue.started_at) >= LOW_AFTER_MS && rate < 0.5 ? { kind: 'low_midway', rate } : null
  }
  if (issue.status !== 'sent' || stats.pending > 0 || age(issue.completed_at) < REPORT_AFTER_MS) return null
  return { kind: rate < 0.75 ? 'report_low' : 'report_ok', rate }
}

type AlertLog = Record<string, string>
async function loadAlertLog(db: SupabaseClient): Promise<AlertLog> {
  const { data } = await db.from('app_settings').select('value').eq('key', ALERTS_KEY).maybeSingle()
  const v = (data as { value?: unknown } | null)?.value
  try {
    const o = typeof v === 'string' ? JSON.parse(v) : v
    return o && typeof o === 'object' ? o as AlertLog : {}
  } catch { return {} }
}

/** true אם מותר לשלוח עכשיו התראה בנושא הזה (ורושם שנשלחה). */
async function claimAlert(db: SupabaseClient, topic: string, now: Date, everyMs = REALERT_MS): Promise<boolean> {
  const log = await loadAlertLog(db)
  const prev = log[topic] ? Date.parse(log[topic]) : 0
  if (now.getTime() - prev < everyMs) return false
  // ניקוי רשומות ישנות (יותר משבוע) כדי שהערך לא יגדל
  for (const [k, t] of Object.entries(log)) if (now.getTime() - Date.parse(t) > 7 * 24 * 3600_000) delete log[k]
  log[topic] = now.toISOString()
  // app_settings.value היא עמודת text: שומרים מחרוזת JSON
  await db.from('app_settings').upsert({ key: ALERTS_KEY, value: JSON.stringify(log), updated_at: now.toISOString() }, { onConflict: 'key' })
  return true
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

async function sendAlert(subject: string, lines: string[]): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey || !ALERT_EMAILS.length) { console.error('[gilyonot-watchdog] אין RESEND_API_KEY או נמענים להתראה:', subject); return }
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6">${lines.map(l => `<p style="margin:0 0 8px">${esc(l)}</p>`).join('')}<p style="margin-top:16px;color:#64748b;font-size:13px">ההתראה נשלחה אוטומטית מהשומר של מערכת הגיליונות.</p></div>`
  try {
    const { error } = await new Resend(apiKey).emails.send({
      from: `התראות גיליון <${GILYONOT_FROM_EMAIL}>`, to: ALERT_EMAILS, subject, html, text: lines.join('\n'),
    })
    if (error) console.error('[gilyonot-watchdog] שליחת ההתראה נכשלה:', error.message)
    else console.log('[gilyonot-watchdog] נשלחה התראה:', subject)
  } catch (e) {
    console.error('[gilyonot-watchdog] שליחת ההתראה נכשלה:', e instanceof Error ? e.message : e)
  }
}

const parashaOf = (p: string | null | undefined) => (p || 'הגיליון השבועי').trim()

/** תקלה מערכתית ב-worker: מייל התראה מיד (פעם בחצי שעה לאותה שגיאה). */
export async function reportGilyonotError(db: SupabaseClient, issueId: string, parasha: string | null, error: string): Promise<void> {
  try {
    console.error(`[gilyonot] ${issueId}: ${error}`)
    if (!(await claimAlert(db, `err:${issueId}:${error.slice(0, 80)}`, new Date()))) return
    await sendAlert(`⚠️ תקלה בשליחת ${parashaOf(parasha)}`, [
      `השליחה של ${parashaOf(parasha)} נתקלה בתקלה:`,
      error,
      'המערכת תנסה שוב אוטומטית כל דקה. אם תוך 5 דקות אין התקדמות תישלח התראה נוספת.',
    ])
  } catch (e) { console.error('[gilyonot-watchdog] reportGilyonotError', e) }
}

const hhmm = (iso: string | null) => iso
  ? new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', hour: '2-digit', minute: '2-digit' })
  : '—'

/** מייל סיכום בסוף שליחה: כמה יצאו, כמה נכשלו ולמה, כמה זמן לקח. נקרא מ-finalize ב-lib/gilyonotSender.ts. */
export async function sendGilyonotSummary(db: SupabaseClient, issueId: string): Promise<void> {
  try {
    if (!(await claimAlert(db, `summary:${issueId}`, new Date()))) return
    const { data: issue } = await db.from('gilyonot_issues').select('parasha, started_at, completed_at, total_count').eq('id', issueId).maybeSingle()
    const i = issue as { parasha: string | null; started_at: string | null; completed_at: string | null; total_count: number | null } | null
    const s = await statsFor(db, issueId)
    const mins = i?.started_at && i?.completed_at ? Math.round((Date.parse(i.completed_at) - Date.parse(i.started_at)) / 60_000) : null
    const n = (x: number) => x.toLocaleString('he-IL')
    await sendAlert(`${parashaOf(i?.parasha)}: השליחה הסתיימה, המסירה עוד נבדקת`, [
      `השליחה של ${parashaOf(i?.parasha)} הסתיימה.`,
      `יצאו מהמערכת לחברת הדיוור: ${n(s.sent)} מתוך ${n(i?.total_count ?? s.sent + s.failed + s.pending)} נמענים.`,
      `אושרה מסירה לתיבה עד עכשיו: ${n(s.delivered ?? 0)}. דוח מסירה יישלח בעוד כשעה.`,
      `נכשלו: ${n(s.failed)}${s.failed && s.errors.length ? ` (${s.errors.join(' | ')})` : ''}.`,
      `התחלה: ${hhmm(i?.started_at ?? null)} · סיום: ${hhmm(i?.completed_at ?? null)}${mins != null ? ` · משך: ${Math.floor(mins / 60)} שעות ו-${mins % 60} דקות` : ''}.`,
      'אחוזי הפתיחה וההקלקות מתעדכנים במסך הגיליונות.',
    ])
  } catch (e) { console.error('[gilyonot-watchdog] sendGilyonotSummary', e) }
}

async function statsFor(db: SupabaseClient, issueId: string): Promise<WatchStats & { errors: string[] }> {
  const count = async (status: string) => {
    const { count: c } = await db.from('gilyonot_deliveries').select('id', { count: 'exact', head: true }).eq('issue_id', issueId).eq('status', status)
    return c ?? 0
  }
  const countDelivered = async () => {
    const { count: c } = await db.from('gilyonot_deliveries').select('id', { count: 'exact', head: true }).eq('issue_id', issueId).not('delivered_at', 'is', null)
    return c ?? 0
  }
  const [pending, sent, failed, delivered] = await Promise.all([count('pending'), count('sent'), count('failed'), countDelivered()])
  const { data: last } = await db.from('gilyonot_deliveries').select('sent_at').eq('issue_id', issueId).eq('status', 'sent')
    .order('sent_at', { ascending: false }).limit(1).maybeSingle()
  const { data: errs } = await db.from('gilyonot_deliveries').select('error').eq('issue_id', issueId).not('error', 'is', null).limit(50)
  const errors = [...new Set(((errs ?? []) as { error: string }[]).map(e => e.error))].slice(0, 3)
  return { pending, sent, failed, delivered, lastSentAt: (last as { sent_at?: string } | null)?.sent_at ?? null, errors }
}

async function reportDelivery(db: SupabaseClient, issue: WatchIssue, stats: WatchStats & { errors: string[] }, now: Date): Promise<void> {
  const c = checkDelivery(issue, stats, now)
  if (!c) return
  const midway = c.kind === 'low_midway'
  if (!(await claimAlert(db, `delivery:${midway ? 'mid' : 'end'}:${issue.id}:${(midway ? issue.started_at : issue.completed_at) ?? ''}`, now, REPORT_ONCE_MS))) return
  const n = (x: number) => x.toLocaleString('he-IL')
  const out = stats.sent + stats.failed, delivered = stats.delivered ?? 0
  const low = c.kind !== 'report_ok'
  await sendAlert(`${low ? '🚨' : '✅'} ${parashaOf(issue.parasha)}: נמסר ל-${n(delivered)} מתוך ${n(out)}`, [
    `אושרה מסירה לתיבה: ${n(delivered)} מתוך ${n(out)} (${Math.round(c.rate * 100)}%).`,
    `בלי אישור מסירה: ${n(Math.max(0, out - delivered))}. מתוכם סומנו ככישלון: ${n(stats.failed)}.`,
    ...(low ? [
      stats.errors.length ? `הסיבות שנרשמו: ${stats.errors.join(' | ')}` : 'לא נרשמה סיבה. צריך לבדוק בלוח של Resend.',
      midway ? 'השליחה עדיין רצה. מומלץ ללחוץ "עצור שליחה" במסך הגיליונות עד שהסיבה תתברר.' : 'רבים מהנמענים כנראה לא קיבלו את הגיליון. לא לשלוח שוב לפני שהסיבה ידועה.',
    ] : []),
  ])
}

/** בדיקה אחת של כל הגיליונות הפעילים. נקרא כל דקה מ-instrumentation.ts. */
export async function runGilyonotWatchdog(now = new Date()): Promise<void> {
  // בשבת ובחג ה-worker לא שולח בכוונה; גם 5 הדקות שאחריהם לא נחשבות תקיעה
  if (isBlockedForMail(now) || isBlockedForMail(new Date(now.getTime() - STALL_MS))) return
  const db = getServiceClient()
  if (!db) return
  const since = new Date(now.getTime() - CLOSED_LOOKBACK_MS).toISOString()
  const { data, error } = await db.from('gilyonot_issues')
    .select('id, parasha, status, started_at, completed_at, total_count')
    .or(`status.eq.sending,and(status.eq.sent,completed_at.gte."${since}")`)
  if (error) { console.error('[gilyonot-watchdog] טעינת הגיליונות נכשלה:', error.message); return }

  for (const issue of (data ?? []) as WatchIssue[]) {
    const stats = await statsFor(db, issue.id)
    const d = diagnose(issue, stats, now)
    if (!d) { await reportDelivery(db, issue, stats, now); continue }
    const name = parashaOf(issue.parasha)
    const actions: string[] = []

    if (d.kind === 'closed_early') {
      const { data: back } = await db.from('gilyonot_issues')
        .update({ status: 'sending', completed_at: null, total_count: stats.pending + stats.sent + stats.failed, updated_at: now.toISOString() })
        .eq('id', issue.id).eq('status', 'sent').select('id').maybeSingle()
      actions.push(back ? 'הגיליון הוחזר אוטומטית לשליחה, והשליחה תמשיך בדקה הקרובה.' : 'ההחזרה לשליחה נכשלה — צריך לבדוק ידנית.')
    } else {
      // ניסיון חוזר: נעילה שפג תוקפה (שרת שנפל באמצע) משתחררת, וספירה שלא נרשמה (הכנה שנקטעה) מושלמת
      const { data: freed } = await db.from('worker_locks').delete().eq('key', LOCK_KEY).lt('expires_at', now.toISOString()).select('key')
      if (freed?.length) actions.push('שוחררה נעילה ישנה של שרת שנפל, השליחה תנסה שוב בדקה הקרובה.')
      if (issue.total_count == null) {
        await db.from('gilyonot_issues').update({ total_count: stats.pending + stats.sent + stats.failed }).eq('id', issue.id).eq('status', 'sending')
        actions.push('הכנת רשימת הנמענים לא הושלמה — הספירה הושלמה והשליחה תמשיך.')
      }
      if (!actions.length) actions.push('המערכת ממשיכה לנסות כל דקה.')
    }

    if (!(await claimAlert(db, `${d.kind}:${issue.id}`, now))) continue
    await sendAlert(`🚨 ${name}: ${d.kind === 'closed_early' ? 'השליחה נעצרה באמצע' : 'השליחה תקועה'}`, [
      d.reason + '.',
      `נשלחו עד עכשיו: ${stats.sent.toLocaleString('he-IL')} · ממתינים: ${stats.pending.toLocaleString('he-IL')} · נכשלו: ${stats.failed.toLocaleString('he-IL')}`,
      stats.errors.length ? `השגיאות האחרונות: ${stats.errors.join(' | ')}` : 'לא נרשמו שגיאות שליחה במיילים עצמם (ייתכן שהשרת נפל או בפריסה).',
      ...actions,
    ])
  }
}
