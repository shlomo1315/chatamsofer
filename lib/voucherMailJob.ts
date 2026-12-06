// ─────────────────────────────────────────────────────────────────────────────
// שליחת שוברי החגים כעבודת רקע (06.12).
//
// 🔴 למה ברקע: ~6,000 מיילים × שני קובצי PDF ≈ שעה ויותר. בבקשה אחת מהדפדפן
// החיבור נותק אחרי דקה, והשליחה נמשכה בשקט בלי שאיש ידע מה מצבה — ונעילה
// "ישנה" אחרי 15 דקות אפשרה לחיצה שנייה ששולחת לכולם פעמיים.
//
// ההתקדמות נשמרת ב-app_settings (holiday_voucher_job:<חלוקה>) ומתעדכנת כל
// כמה שורות; המסך קורא אותה. הנעילה מתחדשת עם ההתקדמות, כך שהיא לעולם אינה
// "ישנה" בזמן שהעבודה חיה. עבודה שנקטעה (פריסה) ממשיכה בלחיצה — מי שכבר
// קיבל (email_sent_at) מדולג.
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { recipientForTestMail, resolveTestMode } from './holidayTestMode'
import { markVoucherReleased } from './holidayVoucherRelease'
import { loadDistInfo, sendVoucherMail, type VoucherBen, type VoucherCenter } from './voucherMail'

export const jobKey = (distId: string) => `holiday_voucher_job:${distId}`
const lockKey = (distId: string) => `holiday_voucher_send_lock:${distId}`
const stopKey = (distId: string) => `holiday_voucher_job_stop:${distId}`
/** עבודה שלא עדכנה התקדמות 3 דקות — מתה (פריסה/קריסה). */
export const JOB_STALE_MS = 3 * 60_000
const PAUSE_MS = 120

export interface VoucherJob {
  state: 'running' | 'done' | 'stopped' | 'failed'
  total: number; sent: number; failed: number; skipped: number
  startedAt: string; heartbeat: string; finishedAt?: string | null
  by?: string | null; error?: string | null
  failures?: { id: string; email: string; error: string }[]
}

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? (v[0] ?? null) : (v ?? null))

export interface SendTarget { id: string; email: string; alreadySent: boolean; ben: VoucherBen | null; center: VoucherCenter | null }

export async function loadVoucherTargets(db: SupabaseClient, distributionId: string): Promise<SendTarget[]> {
  type Row = { id: string; email_sent_at: string | null; approval_status: string | null
    center: VoucherCenter | VoucherCenter[] | null; beneficiary: (VoucherBen & { eligibility_status?: string | null }) | (VoucherBen & { eligibility_status?: string | null })[] | null }
  const { rows } = await fetchAllRows<Row>((from, to) => db.from('distribution_recipients')
    .select('id, email_sent_at, approval_status, center:holiday_centers(city, name, address, hours, phone), beneficiary:beneficiaries(family_name, full_name, spouse_name, gender, id_number, spouse_id_number, phone, phone2, spouse_phone, email, eligibility_status)')
    .eq('distribution_id', distributionId).order('id').range(from, to))
  // 🔴 רק מאושרים, ו"נדחה" בצאצאים לא מקבל שובר.
  return rows.filter(r => r.approval_status === 'approved' && one(r.beneficiary)?.eligibility_status !== 'rejected').map(r => {
    const b = one(r.beneficiary)
    return { id: r.id, email: String(b?.email ?? '').trim(), alreadySent: !!r.email_sent_at, ben: b, center: one(r.center) }
  })
}

/** נמען יחיד (תיבת החגים / שלוחה 5): רק מאושר, ו"נדחה" בצאצאים — לא. center=null ⇒ טרם בחר מוקד. */
export async function voucherTargetFor(db: SupabaseClient, distributionId: string, beneficiaryId: string): Promise<SendTarget | null> {
  const { data } = await db.from('distribution_recipients')
    .select('id, email_sent_at, approval_status, center:holiday_centers(city, name, address, hours, phone), beneficiary:beneficiaries(family_name, full_name, spouse_name, gender, id_number, spouse_id_number, phone, phone2, spouse_phone, email, eligibility_status)')
    .eq('distribution_id', distributionId).eq('beneficiary_id', beneficiaryId).maybeSingle()
  const r = data as { id: string; email_sent_at: string | null; approval_status: string | null
    center: VoucherCenter | VoucherCenter[] | null; beneficiary: (VoucherBen & { eligibility_status?: string | null }) | (VoucherBen & { eligibility_status?: string | null })[] | null } | null
  if (!r || r.approval_status !== 'approved') return null
  const b = one(r.beneficiary)
  if (b?.eligibility_status === 'rejected') return null
  return { id: r.id, email: String(b?.email ?? '').trim(), alreadySent: !!r.email_sent_at, ben: b, center: one(r.center) }
}

export async function readJob(db: SupabaseClient, distId: string): Promise<VoucherJob | null> {
  const { data } = await db.from('app_settings').select('value').eq('key', jobKey(distId)).maybeSingle()
  try { return data?.value ? JSON.parse(String(data.value)) as VoucherJob : null } catch { return null }
}
const writeJob = (db: SupabaseClient, distId: string, job: VoucherJob) =>
  db.from('app_settings').upsert({ key: jobKey(distId), value: JSON.stringify(job), updated_at: new Date().toISOString() }, { onConflict: 'key' })

export const jobAlive = (j: VoucherJob | null) =>
  !!j && j.state === 'running' && Date.now() - Date.parse(j.heartbeat) < JOB_STALE_MS

export async function requestStop(db: SupabaseClient, distId: string) {
  const now = new Date().toISOString()
  await db.from('app_settings').upsert({ key: stopKey(distId), value: now, updated_at: now }, { onConflict: 'key' })
}

/**
 * מתחיל עבודה. מחזיר שגיאה אם כבר רצה. העבודה עצמה ממשיכה אחרי שהבקשה חוזרת.
 * ids — שליחה לשורות מסוימות (גם מי שכבר קיבל, כשנבחר resend).
 */
export async function startVoucherJob(db: SupabaseClient, distId: string, opts: { by?: string | null; ids?: string[]; resend?: boolean }):
  Promise<{ ok: true; job: VoucherJob } | { ok: false; error: string }> {
  const existing = await readJob(db, distId)
  if (jobAlive(existing)) return { ok: false, error: 'שליחה כבר מתבצעת עכשיו. אפשר לעקוב אחריה במסך.' }

  // נעילה: insert = נעילה; נעילה שלא חודשה 3 דקות נחשבת מתה.
  const now = new Date().toISOString()
  let lock = await db.from('app_settings').insert({ key: lockKey(distId), value: now, updated_at: now })
  if (lock.error) {
    const { data: held } = await db.from('app_settings').select('value').eq('key', lockKey(distId)).maybeSingle()
    const heldAt = Date.parse(String((held as { value?: string } | null)?.value ?? ''))
    if (Number.isFinite(heldAt) && Date.now() - heldAt < JOB_STALE_MS) return { ok: false, error: 'שליחה כבר מתבצעת עכשיו.' }
    await db.from('app_settings').delete().eq('key', lockKey(distId))
    lock = await db.from('app_settings').insert({ key: lockKey(distId), value: now, updated_at: now })
    if (lock.error) return { ok: false, error: 'שליחה כבר מתבצעת עכשיו.' }
  }
  await db.from('app_settings').delete().eq('key', stopKey(distId))

  const all = await loadVoucherTargets(db, distId)
  const scoped = opts.ids?.length ? all.filter(r => opts.ids!.includes(r.id)) : all
  const targets = scoped.filter(r => r.email && r.center && (opts.resend || !r.alreadySent))
  const job: VoucherJob = {
    state: 'running', total: targets.length, sent: 0, failed: 0, skipped: scoped.length - targets.length,
    startedAt: now, heartbeat: now, by: opts.by ?? null, failures: [],
  }
  await writeJob(db, distId, job)
  void runJob(db, distId, targets, job, !opts.ids?.length)
  return { ok: true, job }
}

async function runJob(db: SupabaseClient, distId: string, targets: SendTarget[], job: VoucherJob, releaseAll: boolean) {
  const beat = async () => {
    job.heartbeat = new Date().toISOString()
    await writeJob(db, distId, job)
    await db.from('app_settings').update({ value: job.heartbeat, updated_at: job.heartbeat }).eq('key', lockKey(distId))
  }
  try {
    const { data: dRow } = await db.from('distributions').select('test_mode, test_email').eq('id', distId).maybeSingle()
    const testMode = resolveTestMode(dRow as { test_mode?: boolean | null; test_email?: string | null } | null)
    if (testMode.active && !testMode.email) {
      job.state = 'done'; job.error = 'מצב בדיקה בלי כתובת בדיקה — לא נשלח דבר'; job.finishedAt = new Date().toISOString()
      return
    }
    // 🔴 השובר נפתח באזור האישי עם תחילת השליחה האמיתית לכולם.
    if (!testMode.active && releaseAll) await markVoucherReleased(db, distId)
    const dist = await loadDistInfo(db, distId)
    console.log(`[voucher-job] dist=${distId} התחלה: ${targets.length} מיילים${testMode.active ? ' (בדיקה)' : ''}`)

    for (let i = 0; i < targets.length; i++) {
      if (i % 20 === 0) {
        const { data: stop } = await db.from('app_settings').select('key').eq('key', stopKey(distId)).maybeSingle()
        if (stop) { job.state = 'stopped'; break }
        await beat()
      }
      const t = targets[i]
      try {
        const to = recipientForTestMail(testMode, t.email)
        if (!to) throw new Error('אין נמען')
        const res = await sendVoucherMail({
          to, recipientId: t.id, ben: t.ben, center: t.center!, dist,
          subjectPrefix: testMode.active ? '[בדיקה] ' : '',
        })
        if (!res.ok) throw new Error(res.error ?? 'שליחה נכשלה')
        job.sent++
        // ⚠️ במצב בדיקה לא מסמנים — אחרת המשפחה לא תקבל את השובר האמיתי.
        if (!testMode.active) {
          const at = new Date().toISOString()
          await db.from('distribution_recipients').update({
            email_sent_at: at, email_error: null,
            voucher_mail_id: res.id ?? null, voucher_mail_status: 'sent', voucher_mail_status_at: at,
          }).eq('id', t.id)
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'תקלה'
        job.failed++
        if ((job.failures?.length ?? 0) < 50) job.failures!.push({ id: t.id, email: t.email, error: msg })
        await db.from('distribution_recipients').update({ email_error: msg, voucher_mail_status: 'failed', voucher_mail_status_at: new Date().toISOString() }).eq('id', t.id)
      }
      await new Promise(r => setTimeout(r, PAUSE_MS))
    }
    if (job.state === 'running') job.state = 'done'
  } catch (e) {
    job.state = 'failed'; job.error = e instanceof Error ? e.message : 'תקלה'
    console.error('[voucher-job] נכשל:', job.error)
  } finally {
    job.finishedAt = new Date().toISOString(); job.heartbeat = job.finishedAt
    await writeJob(db, distId, job)
    await db.from('app_settings').delete().eq('key', lockKey(distId))
    await db.from('app_settings').delete().eq('key', stopKey(distId))
    console.log(`[voucher-job] dist=${distId} ${job.state}: ${job.sent} נשלחו · ${job.failed} נכשלו`)
  }
}
