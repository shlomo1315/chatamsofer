import { Resend } from 'resend'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/apiAuth'
import { deliverMail } from '@/lib/sendMail'
import { GILYONOT_FROM_EMAIL, GILYONOT_FROM_NAME, normalizeEmail } from '@/lib/gilyonot'
import { escHtml } from '@/lib/gilyonotMail'
import { distributorMailHtml } from '@/lib/gilyonotDistributorServer'
import { readJson, writeJson } from '@/lib/gilyonotNedarimPull'
import { ALERT_EMAILS } from '@/lib/gilyonotWatchdog'

// ─────────────────────────────────────────────────────────────────────────────
// מערך המפיצים: כל הרשמה בטופס באתר (/gilyonot/mefitz/join) נשלחת במייל
// מסודר ל-h10@chasamsofer.info (לשעבר 10@, שנשאר כינוי שלה בגוגל), עם כל פרטי הנרשם.
//  • נשלח מיד אחרי ההגשה (app/api/gilyonot/mefitz/join), וה-worker ב-instrumentation.ts
//    עובר כל 5 דקות על כל מה שלא נשלח (גם הבקשות שהגיעו לפני השינוי, וגם כשלים).
//  • פעם בשבוע (ראשון 09:00) נשלח סיכום לבעלים ולשמרלר (ALERT_EMAILS): כמה נרשמו,
//    איפה ומתי, האם כל המיילים נשלחו ל-10@ ומתי, והאם הכול תקין.
// ⚠️ רק reason='web'. בקשות מנדרים (synagogue_taken וכו') אינן הרשמה דרך האתר.
// ⚠️ הדומיין שלנו לא מקבל מענה אוטומטי (lib/maintenanceReply.ts), ולכן אין סכנת לולאה.
// ─────────────────────────────────────────────────────────────────────────────

export const JOIN_NOTIFY_TO = (process.env.GILYONOT_JOIN_NOTIFY_TO || 'h10@chasamsofer.info').trim()
const MAX_ATTEMPTS = 5
const CLAIM_STALE_MS = 10 * 60_000
const BATCH = 50
const GAP_MS = 700
const STATE_KEY = 'gilyonot_join_notify_state'
const SUMMARY_KEY = 'gilyonot_join_summary_state'
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')
const ADMIN_URL = `${SITE}/admin/gilyonot?tab=distributors`

const APP_COLS = 'id, full_name, phone, email, city, synagogue, address, quantity, notes, status, created_at, handled_at, notify_sent_at, notify_claimed_at, notify_attempts, notify_error, notify_message_id'

export interface JoinApp {
  id: string; full_name: string | null; phone: string | null; email: string | null; city: string | null
  synagogue: string | null; address: string | null; quantity: number | null; notes: string | null
  status: string; created_at: string; handled_at?: string | null
  notify_sent_at?: string | null; notify_claimed_at?: string | null; notify_attempts?: number; notify_error?: string | null; notify_message_id?: string | null
}

const STATUS_LABEL: Record<string, string> = { pending: 'ממתינה לאישור', approved: 'אושרה', dismissed: 'נדחתה' }

/** תאריך ושעה בשעון ישראל, למשל "18.12.2026 · 21:35". */
export function ilTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).map(x => [x.type, x.value]))
  return `${p.day}.${p.month}.${p.year} · ${p.hour}:${p.minute}`
}

/** המייל ל-10@: נרשם אחד, כל הפרטים. */
export function joinNoticeMail(a: JoinApp, backfill = false): { subject: string; html: string } {
  const where = [a.city, a.synagogue].filter(Boolean).join(' · ')
  const subject = `נרשם חדש למערך המפיצים: ${a.full_name ?? 'ללא שם'}${where ? ` · ${where}` : ''}`
  const body = [
    backfill
      ? `נרשם זה הגיש את טופס ההצטרפות למערך המפיצים באתר ב-${ilTime(a.created_at)}, לפני שהופעלה השליחה לתיבה הזו. אלה כל הפרטים שמילא:`
      : 'התקבלה הרשמה חדשה בטופס ההצטרפות למערך המפיצים באתר. אלה כל הפרטים שמילא:',
  ].join('\n\n')
  const outro = [
    'אישור או דחייה של הבקשה: במסך הגיליונות, לשונית "מפיצים" ← "בקשות הצטרפות".',
    ADMIN_URL,
    a.email ? 'אפשר להשיב למייל הזה ישירות, והתשובה תגיע לנרשם.' : '',
  ].filter(Boolean).join('\n\n')
  const html = distributorMailHtml(subject, body, [
    ['שם מלא', a.full_name], ['טלפון', a.phone], ['מייל', a.email], ['עיר', a.city],
    ['בית כנסת', a.synagogue], ['כתובת', a.address], ['כמות שבועית', a.quantity],
    ['הערות', a.notes], ['נרשם בתאריך', ilTime(a.created_at)], ['מצב הבקשה', STATUS_LABEL[a.status] ?? a.status],
  ], outro)
  return { subject, html }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export interface NotifyState { lastRunAt: string | null; lastSent: number; lastFailed: number; lastError: string | null }
const EMPTY_STATE: NotifyState = { lastRunAt: null, lastSent: 0, lastFailed: 0, lastError: null }

let running: Promise<{ sent: number; failed: number }> | null = null

/** שולח ל-10@ כל הרשמה מהאתר שעוד לא נשלחה. ריצה אחת בכל פעם בתהליך. */
export function sendPendingJoinNotices(dbArg?: SupabaseClient): Promise<{ sent: number; failed: number }> {
  if (running) return running
  running = doSend(dbArg).finally(() => { running = null })
  return running
}

async function doSend(dbArg?: SupabaseClient): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 }
  const db = dbArg ?? getServiceClient()
  if (!db) return out
  const { data, error } = await db.from('gilyonot_distributor_applications').select(APP_COLS)
    .eq('reason', 'web').is('notify_sent_at', null).lt('notify_attempts', MAX_ATTEMPTS)
    .order('created_at', { ascending: true }).limit(BATCH)
  if (error) {
    console.error('[gilyonot-join-notify] select failed:', error.message)
    await writeJson(db, STATE_KEY, { ...(await readJson(db, STATE_KEY, EMPTY_STATE)), lastRunAt: new Date().toISOString(), lastError: error.message })
    return out
  }
  let lastError: string | null = null

  for (const a of (data ?? []) as JoinApp[]) {
    // תפיסה: רק מי שעוד לא נשלח ולא נתפס ב-10 הדקות האחרונות (תהליך אחר באמצע שליחה).
    // הנעילה עצמה = notify_attempts: רק תהליך אחד מצליח לקדם אותו מאותו ערך.
    // ⚠️ בלי or() בעדכון: ה-PostgREST שלנו באמזון מחזיר 42703 על כל PATCH עם or (ב-GET זה עובד).
    const now = new Date()
    if (a.notify_claimed_at && now.getTime() - new Date(a.notify_claimed_at).getTime() < CLAIM_STALE_MS) continue
    const { data: claimed, error: claimErr } = await db.from('gilyonot_distributor_applications')
      .update({ notify_claimed_at: now.toISOString(), notify_attempts: (a.notify_attempts ?? 0) + 1 })
      .eq('id', a.id).is('notify_sent_at', null).eq('notify_attempts', a.notify_attempts ?? 0).select('id')
    if (claimErr) { lastError = `תפיסה לשליחה נכשלה: ${claimErr.message}`; console.error('[gilyonot-join-notify] claim failed:', a.id, claimErr.message); out.failed++; continue }
    if (!claimed?.length) continue

    // הרשמה מלפני יותר משעה = נשלחת באיחור (בעיקר הבקשות שהגיעו לפני שהשליחה הופעלה)
    const late = Date.now() - new Date(a.created_at).getTime() > 60 * 60_000
    const { subject, html } = joinNoticeMail(a, late)
    const res = await deliverMail(JOIN_NOTIFY_TO, subject, html, undefined, {
      transactional: true, gmailPriority: 'normal', fromName: GILYONOT_FROM_NAME, fromEmail: GILYONOT_FROM_EMAIL,
      replyTo: normalizeEmail(a.email) ?? undefined, department: 'mailing',
    }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e), id: undefined }))

    if (res.ok) {
      await db.from('gilyonot_distributor_applications').update({
        notify_sent_at: new Date().toISOString(), notify_error: null, notify_message_id: res.id ?? null,
      }).eq('id', a.id)
      out.sent++
    } else {
      lastError = res.error ?? 'שליחה נכשלה'
      await db.from('gilyonot_distributor_applications').update({ notify_error: lastError, notify_claimed_at: null }).eq('id', a.id)
      console.error('[gilyonot-join-notify] send failed:', a.id, lastError)
      out.failed++
    }
    await sleep(GAP_MS)
  }

  await writeJson(db, STATE_KEY, {
    lastRunAt: new Date().toISOString(), lastSent: out.sent, lastFailed: out.failed, lastError,
  } satisfies NotifyState)
  if (out.sent || out.failed) console.log(`[gilyonot-join-notify] sent=${out.sent} failed=${out.failed}`)
  return out
}

// ── הסיכום השבועי ──

export interface SummaryData {
  since: string; until: string
  week: (JoinApp & { delivery?: string | null })[]
  totalWeb: number
  unsentOld: JoinApp[]
  state: NotifyState
}

const DELIVERY_LABEL: Record<string, string> = {
  delivered: 'נמסר לתיבה', sent: 'יצא, ממתין לאישור מסירה', bounced: 'חזר (לא נמסר)', complained: 'סומן כספאם',
  delivery_delayed: 'מסירה מתעכבת', opened: 'נמסר ונפתח', clicked: 'נמסר ונפתח', queued: 'בתור', scheduled: 'מתוזמן', failed: 'נכשל',
}
const BAD_DELIVERY = new Set(['bounced', 'complained', 'failed'])

/** בעיות שמופיעות בראש הסיכום. ריק = הכול תקין. */
export function summaryProblems(d: SummaryData, now = new Date()): string[] {
  const p: string[] = []
  const notSent = d.week.filter(a => !a.notify_sent_at)
  if (notSent.length) p.push(`${notSent.length} הרשמות מהשבוע לא נשלחו ל-${JOIN_NOTIFY_TO}`)
  const older = d.unsentOld.length
  if (older) p.push(`${older} הרשמות מלפני השבוע עדיין לא נשלחו ל-${JOIN_NOTIFY_TO}`)
  const bad = d.week.filter(a => a.delivery && BAD_DELIVERY.has(a.delivery))
  if (bad.length) p.push(`${bad.length} מיילים חזרו או לא נמסרו לתיבה`)
  const late = d.week.filter(a => a.notify_sent_at && new Date(a.notify_sent_at).getTime() - new Date(a.created_at).getTime() > 30 * 60_000)
  if (late.length) p.push(`${late.length} מיילים נשלחו באיחור של יותר מחצי שעה מההרשמה`)
  if (!d.state.lastRunAt) p.push('השליחה האוטומטית עוד לא רצה אף פעם')
  else if (now.getTime() - new Date(d.state.lastRunAt).getTime() > 30 * 60_000) p.push(`השליחה האוטומטית לא רצה מאז ${ilTime(d.state.lastRunAt)}`)
  if (d.state.lastError) p.push(`שגיאה אחרונה בשליחה: ${d.state.lastError}`)
  return p
}

export function weeklySummaryMail(d: SummaryData, now = new Date()): { subject: string; html: string; text: string } {
  const problems = summaryProblems(d, now)
  const n = d.week.length
  const subject = `סיכום שבועי · מפיצים חדשים: ${n === 0 ? 'אין נרשמים השבוע' : n === 1 ? 'נרשם אחד' : `${n} נרשמים`}${problems.length ? ' · ⚠️ יש בעיה' : ' · הכול תקין'}`

  const byCity = new Map<string, number>()
  for (const a of d.week) { const c = a.city || 'ללא עיר'; byCity.set(c, (byCity.get(c) ?? 0) + 1) }
  const cities = [...byCity].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0], 'he'))

  const td = 'padding:6px 8px;border-bottom:1px solid #e2e8f0;font-size:13px;vertical-align:top;'
  const th = 'padding:6px 8px;background:#f1f5f9;font-size:12px;color:#475569;text-align:right;'
  const sentCell = (a: SummaryData['week'][number]) => a.notify_sent_at
    ? `<span style="color:#15803d;">✓ ${escHtml(ilTime(a.notify_sent_at))}</span>${a.delivery ? `<br/><span style="color:${BAD_DELIVERY.has(a.delivery) ? '#b91c1c' : '#64748b'};font-size:12px;">${escHtml(DELIVERY_LABEL[a.delivery] ?? a.delivery)}</span>` : ''}`
    : `<span style="color:#b91c1c;">✗ לא נשלח${a.notify_error ? ` · ${escHtml(a.notify_error)}` : ''}</span>`
  const rows = d.week.map(a => `<tr>
<td style="${td}white-space:nowrap;">${escHtml(ilTime(a.created_at))}</td>
<td style="${td}">${escHtml(a.full_name ?? '')}<br/><span style="color:#64748b;font-size:12px;">${escHtml(a.phone ?? '')}</span></td>
<td style="${td}">${escHtml([a.city, a.synagogue].filter(Boolean).join(' · '))}${a.address ? `<br/><span style="color:#64748b;font-size:12px;">${escHtml(a.address)}</span>` : ''}</td>
<td style="${td}">${a.quantity ?? ''}</td>
<td style="${td}">${escHtml(STATUS_LABEL[a.status] ?? a.status)}</td>
<td style="${td}">${sentCell(a)}</td></tr>`).join('')

  const status = problems.length
    ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:12px 14px;margin:0 0 16px;"><b style="color:#b91c1c;">⚠️ נמצאו בעיות:</b><ul style="margin:6px 0 0;padding-right:18px;color:#7f1d1d;">${problems.map(x => `<li>${escHtml(x)}</li>`).join('')}</ul></div>`
    : `<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:12px 14px;margin:0 0 16px;color:#166534;"><b>✓ הכול עובד תקין.</b> כל ההרשמות נשלחו ל-${escHtml(JOIN_NOTIFY_TO)}, והשליחה האוטומטית רצה לאחרונה ב-${escHtml(ilTime(d.state.lastRunAt))}.</div>`

  const html = `<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8"/><title>${escHtml(subject)}</title></head>
<body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;direction:rtl;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:720px;background:#ffffff;border-radius:12px;overflow:hidden;">
<tr><td style="background:#2563eb;padding:20px 24px;"><h1 style="margin:0;color:#ffffff;font-size:20px;">סיכום שבועי · הרשמה למערך המפיצים באתר</h1>
<p style="margin:6px 0 0;color:#dbeafe;font-size:13px;">${escHtml(ilTime(d.since))} עד ${escHtml(ilTime(d.until))}</p></td></tr>
<tr><td style="padding:24px;color:#0f172a;">
${status}
<p style="margin:0 0 6px;font-size:16px;"><b>${n}</b> נרשמו השבוע להיות מפיצים · <b>${d.totalWeb}</b> נרשמו דרך האתר מאז ומעולם.</p>
${cities.length ? `<p style="margin:0 0 16px;font-size:14px;color:#334155;">לפי עיר: ${cities.map(([c, k]) => `${escHtml(c)} (${k})`).join(' · ')}</p>` : ''}
${n ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin-top:8px;">
<tr><th style="${th}">מתי נרשם</th><th style="${th}">שם וטלפון</th><th style="${th}">איפה</th><th style="${th}">כמות</th><th style="${th}">מצב</th><th style="${th}">נשלח ל-10@</th></tr>${rows}</table>` : ''}
${d.unsentOld.length ? `<p style="margin:16px 0 0;font-size:14px;color:#b91c1c;">עדיין לא נשלחו מלפני השבוע: ${d.unsentOld.map(a => `${escHtml(a.full_name ?? '')} (${escHtml(ilTime(a.created_at))})`).join(' · ')}</p>` : ''}
<p style="margin:18px 0 0;font-size:13px;color:#64748b;">השליחה ל-${escHtml(JOIN_NOTIFY_TO)}: מיד עם ההרשמה, ובדיקה חוזרת כל 5 דקות. ריצה אחרונה: ${escHtml(ilTime(d.state.lastRunAt) || 'עוד לא רצה')}.<br/>
הבקשות במסך: <a href="${ADMIN_URL}" style="color:#2563eb;">${ADMIN_URL}</a></p>
</td></tr>
<tr><td style="padding:14px 24px;background:#f8fafc;color:#94a3b8;font-size:12px;">${escHtml(GILYONOT_FROM_NAME)} · נשלח אוטומטית כל יום ראשון</td></tr>
</table></td></tr></table></body></html>`

  const text = [
    subject, '', ...(problems.length ? ['בעיות:', ...problems.map(x => `- ${x}`), ''] : ['הכול עובד תקין.', '']),
    `${n} נרשמו השבוע, ${d.totalWeb} מאז ומעולם.`,
    ...d.week.map(a => `${ilTime(a.created_at)} · ${a.full_name ?? ''} · ${[a.city, a.synagogue].filter(Boolean).join(' · ')} · ${a.notify_sent_at ? `נשלח ל-10@ ב-${ilTime(a.notify_sent_at)}` : 'לא נשלח'}`),
  ].join('\n')
  return { subject, html, text }
}

async function deliveryStatus(resend: Resend | null, id: string | null | undefined): Promise<string | null> {
  if (!resend || !id) return null
  try {
    const { data } = await resend.emails.get(id)
    return (data as { last_event?: string } | null)?.last_event ?? null
  } catch { return null }
}

export async function collectWeeklySummary(db: SupabaseClient, now = new Date()): Promise<SummaryData> {
  const last = await readJson(db, SUMMARY_KEY, { lastSentAt: null as string | null })
  const since = last.lastSentAt ?? new Date(now.getTime() - 7 * 24 * 60 * 60_000).toISOString()
  const until = now.toISOString()
  const [{ data: week }, { count }, { data: old }, state] = await Promise.all([
    db.from('gilyonot_distributor_applications').select(APP_COLS).eq('reason', 'web').gte('created_at', since).lt('created_at', until).order('created_at').limit(1000),
    db.from('gilyonot_distributor_applications').select('id', { count: 'exact', head: true }).eq('reason', 'web'),
    db.from('gilyonot_distributor_applications').select(APP_COLS).eq('reason', 'web').lt('created_at', since).is('notify_sent_at', null).order('created_at').limit(200),
    readJson(db, STATE_KEY, EMPTY_STATE),
  ])
  const key = process.env.RESEND_API_KEY
  const resend = key ? new Resend(key) : null
  const rows: SummaryData['week'] = []
  for (const a of (week ?? []) as JoinApp[]) {
    rows.push({ ...a, delivery: await deliveryStatus(resend, a.notify_message_id) })
    if (resend && a.notify_message_id) await sleep(250) // מגבלת הקצב של Resend
  }
  return { since, until, week: rows, totalWeb: count ?? 0, unsentOld: (old ?? []) as JoinApp[], state }
}

/** הסיכום השבועי לבעלים ולשמרלר. markSent=false לבדיקה בלי לקדם את החותמת. */
export async function runWeeklyJoinSummary(opts: { markSent?: boolean; to?: string[] } = {}): Promise<{ sent: boolean; count?: number; error?: string }> {
  const db = getServiceClient()
  if (!db) return { sent: false, error: 'השרת אינו מוגדר' }
  const apiKey = process.env.RESEND_API_KEY
  const to = opts.to?.length ? opts.to : ALERT_EMAILS
  if (!apiKey || !to.length) return { sent: false, error: 'אין RESEND_API_KEY או נמענים' }
  // ⚠️ בזמן פריסה רצים שני שרתים במקביל: סיכום שכבר נשלח השבוע לא נשלח שוב
  if (opts.markSent !== false) {
    const last = await readJson(db, SUMMARY_KEY, { lastSentAt: null as string | null })
    if (last.lastSentAt && Date.now() - new Date(last.lastSentAt).getTime() < 5 * 24 * 60 * 60_000) return { sent: false, error: 'already_sent' }
  }
  // לפני הסיכום: שולחים כל מה שנשאר, כדי שהדוח ישקף מצב עדכני
  await sendPendingJoinNotices(db).catch(() => {})
  const data = await collectWeeklySummary(db)
  const { subject, html, text } = weeklySummaryMail(data)
  const { error } = await new Resend(apiKey).emails.send({ from: `${GILYONOT_FROM_NAME} <${GILYONOT_FROM_EMAIL}>`, to, subject, html, text })
  if (error) return { sent: false, error: error.message }
  if (opts.markSent !== false) await writeJson(db, SUMMARY_KEY, { lastSentAt: data.until })
  return { sent: true, count: data.week.length }
}
