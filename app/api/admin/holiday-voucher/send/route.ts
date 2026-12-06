import { NextResponse, type NextRequest } from 'next/server'
import { unauthorized, getServiceClient, requirePermission } from '@/lib/apiAuth'
import { distributionDisabledError } from '@/lib/distributionEnabled'
import { resolveTestMode, recipientForTestMail } from '@/lib/holidayTestMode'
import { isVoucherReleased } from '@/lib/holidayVoucherRelease'
import { loadDistInfo, sendVoucherMail } from '@/lib/voucherMail'
import { jobAlive, loadVoucherTargets, readJob, requestStop, startVoucherJob } from '@/lib/voucherMailJob'
import { readStatusJob, startStatusRefresh } from '@/lib/voucherMailStatus'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// שליחת שוברי החגים במייל (06.12 — מייל מכובד, שובר צבעוני + שחור-לבן, מעקב).
//
// 🔴 נשלח רק למאושרים שבחרו מוקד ויש להם מייל.
// 🔴 GET = מצב בלבד. POST דורש confirm:true — קריאה מקרית לא תשלח אלפי מיילים.
// 🔴 שליחה לכולם (או ליותר מ-30) = עבודת רקע עם התקדמות (lib/voucherMailJob).
//    שליחה לשורות בודדות מהטבלה — מיידית, כמו קודם.
// ─────────────────────────────────────────────────────────────────────────────

const SYNC_MAX = 30

export async function GET(request: NextRequest) {
  const staff = await requirePermission('distributions', 'view')
  if (!staff) return unauthorized()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const distributionId = request.nextUrl.searchParams.get('distribution_id') ?? ''
  if (!distributionId) return NextResponse.json({ error: 'חסר מזהה חלוקה' }, { status: 400 })

  // ?job=1 — רק מצב העבודות (לסקירה תכופה מהמסך, בלי לטעון את כל הנמענים).
  const [job, statusJob] = await Promise.all([readJob(db, distributionId), readStatusJob(db, distributionId)])
  if (request.nextUrl.searchParams.get('job')) {
    return NextResponse.json({ job, running: jobAlive(job), statusJob }, { headers: { 'Cache-Control': 'no-store' } })
  }

  const rows = await loadVoucherTargets(db, distributionId)
  const withCenter = rows.filter(r => r.center)
  return NextResponse.json({
    total: rows.length,
    registered: rows.length,
    released: await isVoucherReleased(db, distributionId),
    withCenter: withCenter.length,
    sendable: rows.filter(r => r.email && r.center && !r.alreadySent).length,
    alreadySent: withCenter.filter(r => r.alreadySent).length,
    noCenter: rows.length - withCenter.length,
    noEmail: withCenter.filter(r => !r.email).length,
    job, running: jobAlive(job), statusJob,
  }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('distributions', 'edit')
  if (!staff) return unauthorized()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const body = await request.json().catch(() => ({})) as {
    distribution_id?: string; confirm?: boolean; ids?: string[]; resend?: boolean
    /** ⚠️ דריסת כתובת לשורה *אחת* בלבד. */
    email?: string
    /** מייל בדיקה למנהל עצמו: מייל ושוברים לדוגמה, בלי סימון ובלי שחרור. */
    test_me?: boolean
    /** עם test_me: ת"ז של המשפחה לדוגמה. */
    test_id?: string
    action?: 'stop' | 'refresh_status'
  }
  if (!body.confirm) return NextResponse.json({ error: 'נדרש אישור מפורש לשליחה' }, { status: 400 })
  const distributionId = String(body.distribution_id ?? '')
  if (!distributionId) return NextResponse.json({ error: 'חסר מזהה חלוקה' }, { status: 400 })

  if (body.action === 'stop') {
    await requestStop(db, distributionId)
    return NextResponse.json({ ok: true })
  }
  if (body.action === 'refresh_status') {
    const r = await startStatusRefresh(db, distributionId)
    return r.ok ? NextResponse.json({ ok: true, total: r.total }) : NextResponse.json({ error: r.error }, { status: 409 })
  }

  const off = await distributionDisabledError(db, distributionId)
  if (off) return NextResponse.json({ error: off }, { status: 409 })

  // ── מייל בדיקה למנהל ──
  if (body.test_me) {
    const to = (staff.email ?? '').trim()
    if (!to) return NextResponse.json({ error: 'אין כתובת מייל למשתמש המחובר' }, { status: 400 })
    const all = await loadVoucherTargets(db, distributionId)
    // test_id — שובר של משפחה מסוימת (ת"ז הבעל או האשה), עדיין רק לכתובת המנהל.
    const want = String(body.test_id ?? '').replace(/\D/g, '').replace(/^0+/, '')
    const norm = (v: string | null | undefined) => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '')
    const sample = want
      ? all.find(r => r.center && (norm(r.ben?.id_number) === want || norm(r.ben?.spouse_id_number) === want))
      : all.find(r => r.center)
    if (want && !sample) return NextResponse.json({ error: 'לא נמצאה משפחה מאושרת עם מוקד לת"ז הזו' }, { status: 404 })
    if (!sample) return NextResponse.json({ error: 'אין משפחה עם מוקד, אין ממה לבנות שובר לדוגמה' }, { status: 409 })
    const res = await sendVoucherMail({
      to, recipientId: sample.id, ben: sample.ben, center: sample.center!, dist: await loadDistInfo(db, distributionId),
      subjectPrefix: '[בדיקה] ',
    })
    if (!res.ok) return NextResponse.json({ error: res.error ?? 'שליחת הבדיקה נכשלה' }, { status: 502 })
    return NextResponse.json({ ok: true, testSentTo: to })
  }

  const ids = body.ids?.filter(Boolean) ?? []

  // ── שליחה לכולם / לאצווה גדולה — ברקע ──
  if (!ids.length || ids.length > SYNC_MAX) {
    const r = await startVoucherJob(db, distributionId, { by: staff.email ?? null, ids, resend: !!body.resend })
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 })
    console.log(`[holiday-voucher] עבודת שליחה התחילה: ${r.job.total} מיילים · ${staff.email ?? ''}`)
    return NextResponse.json({ ok: true, job: r.job, background: true })
  }

  // ── שורות בודדות — מיידי ──
  const all = await loadVoucherTargets(db, distributionId)
  const scoped = all.filter(r => ids.includes(r.id))
  // 🔴 דריסת כתובת — רק לשורה אחת (על אצווה הייתה שולחת את כל השוברים לאותה כתובת),
  // ונשמרת גם בכרטסת כדי שהשליחה הבאה לא תיכשל שוב באותה כתובת.
  const override = String(body.email ?? '').trim()
  if (override && scoped.length === 1) {
    const row = scoped[0]
    if (override !== row.email) {
      const { data: recRow } = await db.from('distribution_recipients').select('beneficiary_id').eq('id', row.id).maybeSingle()
      const benId = (recRow as { beneficiary_id?: string | null } | null)?.beneficiary_id
      if (benId) await db.from('beneficiaries').update({ email: override }).eq('id', benId)
    }
    row.email = override
  }
  const targets = scoped.filter(r => r.email && r.center && (body.resend || !r.alreadySent))
  const skipped = {
    skippedNoCenter: scoped.filter(r => !r.center).length,
    skippedNoEmail: scoped.filter(r => r.center && !r.email).length,
    skippedAlreadySent: scoped.filter(r => r.center && r.email && r.alreadySent && !body.resend).length,
  }
  if (!targets.length) return NextResponse.json({ ok: true, sent: 0, failed: 0, ...skipped, note: 'אין למי לשלוח' })

  const { data: dRow } = await db.from('distributions').select('test_mode, test_email').eq('id', distributionId).maybeSingle()
  const testMode = resolveTestMode(dRow as { test_mode?: boolean | null; test_email?: string | null } | null)
  if (testMode.active && !testMode.email) return NextResponse.json({ ok: true, sent: 0, failed: 0, ...skipped, testMode: true, note: 'מצב בדיקה בלי כתובת בדיקה — לא נשלח דבר' })
  const dist = await loadDistInfo(db, distributionId)

  let sent = 0, failed = 0
  const failures: { id: string; email: string; error: string }[] = []
  for (const t of targets) {
    const to = recipientForTestMail(testMode, t.email)
    const res = to
      ? await sendVoucherMail({ to, recipientId: t.id, ben: t.ben, center: t.center!, dist, subjectPrefix: testMode.active ? '[בדיקה] ' : '' })
      : { ok: false, error: 'אין נמען' }
    const at = new Date().toISOString()
    if (res.ok) {
      sent++
      if (!testMode.active) {
        await db.from('distribution_recipients').update({
          email_sent_at: at, email_error: null,
          voucher_mail_id: ('id' in res ? res.id : null) ?? null, voucher_mail_status: 'sent', voucher_mail_status_at: at,
        }).eq('id', t.id)
      }
    } else {
      failed++
      failures.push({ id: t.id, email: t.email, error: res.error ?? 'שליחה נכשלה' })
      await db.from('distribution_recipients').update({ email_error: res.error ?? 'שליחה נכשלה', voucher_mail_status: 'failed', voucher_mail_status_at: at }).eq('id', t.id)
    }
  }
  return NextResponse.json({ ok: true, sent, failed, ...skipped, testMode: testMode.active, failures })
}
