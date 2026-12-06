import { voucherFamilyName } from '@/lib/voucherFamilyName'
import { NextResponse, type NextRequest } from 'next/server'
import { unauthorized, getServiceClient, requirePermission } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { distributionDisabledError } from '@/lib/distributionEnabled'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { buildHolidayVoucher } from '@/lib/holidayVoucher'
import { loadHolidayVoucherTexts } from '@/lib/holidayVoucherTexts'
import { holidayDistributionLabel } from '@/lib/holidayVoucher'
import { resolveTestMode, recipientForTestMail } from '@/lib/holidayTestMode'
import { isVoucherReleased, markVoucherReleased } from '@/lib/holidayVoucherRelease'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// שליחת שוברי החגים במייל.
//
// 🔴 נשלח **רק** למי שבחר מוקד: השובר כולו בנוי סביב המוקד, ובלעדיו הוא
// דף ריק שמבלבל יותר משהוא עוזר.
//
// 🔴 GET = תצוגה מקדימה בלבד. POST דורש confirm:true — קריאה מקרית לא
// תשלח אלפי מיילים.
//
// ⚠️ סדרתי עם השהיה: שליחה מקבילה של אלפי מיילים חוטפת חסימת קצב, ואז
// חלק נשלחים וחלק לא בלי שאיש יידע מי.
// ─────────────────────────────────────────────────────────────────────────────

interface CenterRel { city: string; name: string; address: string | null; hours: string | null; phone: string | null }
interface BenRel { family_name: string | null; full_name: string | null; spouse_name?: string | null; gender?: string | null; email: string | null; eligibility_status?: string | null }

/** ⚠️ Supabase מטפס יחסי join כמערך גם כשהם יחידים — ראו holiday-load. */
interface Row {
  id: string
  email_sent_at: string | null
  center: CenterRel | CenterRel[] | null
  beneficiary: BenRel | BenRel[] | null
}

/** Supabase מחזיר יחסי join כמערך גם כשהם יחידים. */
const one = <T,>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null)

const voucherMailHtml = (c: CenterRel) => `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"/></head>
<body style="direction:rtl;text-align:right;font-family:'Heebo',Arial,sans-serif;font-size:14px;line-height:1.7;color:#1e293b;">
<p>שלום וברכה,</p>
<p>מצורף שובר חלוקת החגים שלכם.</p>
<p><strong>מוקד החלוקה:</strong> ${c.city === c.name ? c.city : `${c.city} · ${c.name}`}
${c.hours ? `<br/><strong>ימים ושעות:</strong> ${c.hours}` : ''}
${c.address ? `<br/><strong>כתובת:</strong> ${c.address}` : ''}</p>
<p>יש להדפיס את השובר המצורף ולהביאו למוקד. לא ניתן לקבל את הכרטיס במוקד אחר.</p>
<p>בברכת חג כשר ושמח,<br/>איגוד הצאצאים · היכל החתם סופר</p>
</body></html>`

async function loadRows(
  db: NonNullable<ReturnType<typeof getServiceClient>>,
  distributionId: string,
) {
  // ⚠️ fetchAllRows — תקרת 1,000 השקטה הייתה חותכת את הרשימה.
  const { rows } = await fetchAllRows<Row>((from, to) => db
    .from('distribution_recipients')
    .select('id, email_sent_at, center:holiday_centers(city, name, address, hours, phone), beneficiary:beneficiaries(family_name, full_name, spouse_name, gender, email, eligibility_status)')
    .eq('distribution_id', distributionId)
    .range(from, to))

  // 🔴 02.12: "נדחה" בצאצאים לא מקבל שובר.
  return rows.filter(r => one(r.beneficiary)?.eligibility_status !== 'rejected').map(r => {
    const c = one(r.center)
    const b = one(r.beneficiary)
    return {
      id: r.id,
      alreadySent: !!r.email_sent_at,
      email: (b?.email ?? '').trim(),
      familyName: voucherFamilyName(b),
      center: c,
    }
  })
}

export async function GET(request: NextRequest) {
  const staff = await requirePermission('distributions', 'view')
  if (!staff) return unauthorized()

  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const distributionId = request.nextUrl.searchParams.get('distribution_id') ?? ''
  if (!distributionId) return NextResponse.json({ error: 'חסר מזהה חלוקה' }, { status: 400 })

  const rows = await loadRows(db, distributionId)
  const sendable = rows.filter(r => r.email && r.center && !r.alreadySent)

  const withCenter = rows.filter(r => r.center)
  return NextResponse.json({
    total: rows.length,
    registered: rows.length,
    released: await isVoucherReleased(db, distributionId),
    withCenter: withCenter.length,
    sendable: sendable.length,
    alreadySent: withCenter.filter(r => r.alreadySent).length,
    // ⚠️ מדווח מי לא יקבל ולמה — אחרת ההפרש נראה כתקלה.
    noCenter: rows.length - withCenter.length,
    noEmail: withCenter.filter(r => !r.email).length,
  })
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('distributions', 'edit')
  if (!staff) return unauthorized()

  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const body = await request.json().catch(() => ({})) as {
    distribution_id?: string; confirm?: boolean; ids?: string[]; resend?: boolean
    /** ⚠️ דריסת כתובת לשורה *אחת* בלבד — ראו הבדיקה למטה. */
    email?: string
    /** מייל בדיקה למנהל עצמו: שובר לדוגמה, בלי סימון ובלי שחרור. */
    test_me?: boolean
  }
  // 🔴 שער האישור.
  if (!body.confirm) return NextResponse.json({ error: 'נדרש אישור מפורש לשליחה' }, { status: 400 })

  const distributionId = String(body.distribution_id ?? '')
  if (!distributionId) return NextResponse.json({ error: 'חסר מזהה חלוקה' }, { status: 400 })
  const off = await distributionDisabledError(db, distributionId)
  if (off) return NextResponse.json({ error: off }, { status: 409 })

  const all = await loadRows(db, distributionId)

  // ── מייל בדיקה למנהל ──
  // 🔴 נשלח רק לכתובת של המנהל המחובר, לא מסמן email_sent_at ולא משחרר.
  if (body.test_me) {
    const to = (staff.email ?? '').trim()
    if (!to) return NextResponse.json({ error: 'אין כתובת מייל למשתמש המחובר' }, { status: 400 })
    const sample = all.find(r => r.center)
    if (!sample) return NextResponse.json({ error: 'אין משפחה עם מוקד, אין ממה לבנות שובר לדוגמה' }, { status: 409 })
    const { data: dRow } = await db.from('distributions')
      .select('name, year, amount_per_family').eq('id', distributionId).maybeSingle()
    const d = dRow as { name?: string | null; year?: string | null; amount_per_family?: number | string | null } | null
    const amt = d?.amount_per_family != null ? Number(d.amount_per_family) : null
    const c = sample.center!
    const pdf = await buildHolidayVoucher({
      familyName: sample.familyName,
      centerLabel: c.city === c.name ? c.city : `${c.city} · ${c.name}`,
      centerAddress: c.address, centerHours: c.hours, centerPhone: c.phone,
      distributionName: holidayDistributionLabel(d?.name, d?.year),
      amount: Number.isFinite(amt) ? amt : null,
      texts: await loadHolidayVoucherTexts(db),
    })
    const res = await deliverMail(
      to, `[בדיקה · ${sample.familyName}] שובר חלוקת חגים — היכל החתם סופר`, voucherMailHtml(c),
      [{ filename: 'שובר-חלוקת-חגים.pdf', mimeType: 'application/pdf', contentB64: Buffer.from(pdf).toString('base64') }],
      mailFor('holidays'),
    )
    if (!res.ok) return NextResponse.json({ error: res.error ?? 'שליחת הבדיקה נכשלה' }, { status: 502 })
    return NextResponse.json({ ok: true, testSentTo: to })
  }

  const scoped = body.ids?.length ? all.filter(r => body.ids!.includes(r.id)) : all

  // ── דריסת כתובת מחלונית השובר ──
  //
  // 🔴 מותרת רק כששולחים לשורה *אחת*: דריסה על אצווה הייתה שולחת את
  // השוברים של כל המשפחות לאותה כתובת.
  //
  // ⚠️ נשמרת גם בכרטסת: כתובת שגויה מתגלה בדיוק ברגע הזה, ותיקון שחי רק
  // בשליחה הזו היה אובד — והשליחה הבאה הייתה נכשלת שוב באותה כתובת.
  const override = String(body.email ?? '').trim()
  if (override && scoped.length === 1) {
    const row = scoped[0]
    if (override !== row.email) {
      const { data: recRow } = await db.from('distribution_recipients')
        .select('beneficiary_id').eq('id', row.id).maybeSingle()
      const benId = (recRow as { beneficiary_id?: string | null } | null)?.beneficiary_id
      if (benId) await db.from('beneficiaries').update({ email: override }).eq('id', benId)
    }
    row.email = override
  }
  // ⚠️ resend מפורש בלבד: בלעדיו מי שכבר קיבל אינו מקבל שוב, כדי שלחיצה
  // שנייה על הכפתור לא תציף את כולם בשובר כפול.
  const targets = scoped.filter(r => r.email && r.center && (body.resend || !r.alreadySent))
  // ⚠️ הדוח מפריד מי דולג ולמה, כדי שההפרש מול הרשימה לא ייראה כתקלה.
  const skippedNoCenter = scoped.filter(r => !r.center).length
  const skippedNoEmail = scoped.filter(r => r.center && !r.email).length
  const skippedAlreadySent = scoped.filter(r => r.center && r.email && r.alreadySent && !body.resend).length
  const skipped = { skippedNoCenter, skippedNoEmail, skippedAlreadySent }

  if (!targets.length) return NextResponse.json({ ok: true, sent: 0, failed: 0, ...skipped, note: 'אין למי לשלוח' })

  // 🔴 נעילה מפני שליחה מקבילה: לחיצה כפולה או שני מנהלים היו שולחים
  // לכולם פעמיים (email_sent_at מסומן רק אחרי כל שליחה). insert = נעילה,
  // התנגשות מפתח = תפוסה. נעילה ישנה מ-15 דקות נחשבת תקועה.
  const lockKey = `holiday_voucher_send_lock:${distributionId}`
  const nowIso = new Date().toISOString()
  let lock = await db.from('app_settings').insert({ key: lockKey, value: nowIso, updated_at: nowIso })
  if (lock.error) {
    const { data: held } = await db.from('app_settings').select('value').eq('key', lockKey).maybeSingle()
    const heldAt = Date.parse(String((held as { value?: string } | null)?.value ?? ''))
    if (Number.isFinite(heldAt) && Date.now() - heldAt < 15 * 60_000) {
      return NextResponse.json({ error: 'שליחה כבר מתבצעת עכשיו. המתן לסיומה.' }, { status: 409 })
    }
    await db.from('app_settings').delete().eq('key', lockKey)
    lock = await db.from('app_settings').insert({ key: lockKey, value: nowIso, updated_at: nowIso })
    if (lock.error) return NextResponse.json({ error: 'שליחה כבר מתבצעת עכשיו. המתן לסיומה.' }, { status: 409 })
  }
  try {
    return await sendBatch(db)
  } finally {
    await db.from('app_settings').delete().eq('key', lockKey)
  }

  async function sendBatch(db: NonNullable<ReturnType<typeof getServiceClient>>) {
  console.log(`[holiday-voucher] שולח ${targets.length} שוברים · ${staff!.email ?? ''}`)

  // 🔴 המלל הערוך, נטען פעם אחת לכל האצווה ולא פר-שובר.
  const texts = await loadHolidayVoucherTexts(db)

  // 🔴 שם החלוקה והסכום — נשמטו מהשובר לגמרי. המשפחה קיבלה שובר בלי
  // לדעת לאיזו חלוקה הוא שייך וכמה נטען לכרטיס.
  const { data: distRow } = await db
    .from('distributions')
    .select('name, year, amount_per_family, test_mode, test_email')
    .eq('id', distributionId)
    .maybeSingle()
  const dist = distRow as {
    name?: string | null; year?: string | null; amount_per_family?: number | string | null
    test_mode?: boolean | null; test_email?: string | null
  } | null

  // 🔴 מצב בדיקה: המייל *לעולם* אינו יוצא למשפחה. ראו lib/holidayTestMode.
  const testMode = resolveTestMode(dist)
  if (testMode.active && !testMode.email) {
    return NextResponse.json({
      ok: true, sent: 0, failed: 0, ...skipped, testMode: true,
      note: 'מצב בדיקה בלי כתובת בדיקה — לא נשלח דבר',
    })
  }
  const distributionName = holidayDistributionLabel(dist?.name, dist?.year)
  // ⚠️ numeric מגיע כמחרוזת מ-PostgREST — Number() ולא שימוש ישיר.
  const amount = dist?.amount_per_family != null ? Number(dist.amount_per_family) : null

  // 🔴 השובר נפתח באזור האישי באותו רגע: רק בשליחה אמיתית לכולם (בלי ids),
  // ולא במצב בדיקה. משפחה בלי מייל רואה אותו באזור האישי גם כן.
  if (!testMode.active && !body.ids?.length) await markVoucherReleased(db, distributionId)

  let sent = 0, failed = 0
  const failures: { id: string; email: string; error: string }[] = []

  for (const t of targets) {
    try {
      const c = t.center!
      const pdf = await buildHolidayVoucher({
        familyName: t.familyName,
        centerLabel: c.city === c.name ? c.city : `${c.city} · ${c.name}`,
        centerAddress: c.address,
        centerHours: c.hours,
        centerPhone: c.phone,
        distributionName,
        amount: Number.isFinite(amount) ? amount : null,
        texts,
      })

      const html = voucherMailHtml(c)

      // 🔴 הנמען האמיתי — במצב בדיקה זו כתובת הבדיקה ולעולם לא המשפחה.
      const to = recipientForTestMail(testMode, t.email)
      if (!to) { failed++; failures.push({ id: t.id, email: t.email, error: 'אין נמען' }); continue }

      const res = await deliverMail(
        to, testMode.active
          ? `[בדיקה · ${t.familyName}] שובר חלוקת חגים — היכל החתם סופר`
          : 'שובר חלוקת חגים — היכל החתם סופר', html,
        [{ filename: 'שובר-חלוקת-חגים.pdf', mimeType: 'application/pdf', contentB64: Buffer.from(pdf).toString('base64') }],
        mailFor('holidays'),
      )

      if (res.ok) {
        sent++
        // 🔴 לא מסמנים במצב בדיקה: email_sent_at הוא בדיוק מה שמונע
        // שליחה חוזרת, ושורה שסומנה בבדיקה לא תקבל את השובר האמיתי —
        // המשפחה נשארת בלי שובר, בשקט.
        if (!testMode.active) {
          await db.from('distribution_recipients')
            .update({ email_sent_at: new Date().toISOString(), email_error: null }).eq('id', t.id)
        }
      } else {
        failed++
        failures.push({ id: t.id, email: t.email, error: res.error ?? 'שליחה נכשלה' })
        await db.from('distribution_recipients')
          .update({ email_error: res.error ?? 'שליחה נכשלה' }).eq('id', t.id)
      }
    } catch (e) {
      failed++
      const msg = e instanceof Error ? e.message : 'תקלה'
      failures.push({ id: t.id, email: t.email, error: msg })
      // ⚠️ כשל באחד אינו מפיל את המנה — ממשיכים לשאר.
      await db.from('distribution_recipients').update({ email_error: msg }).eq('id', t.id)
    }

    await new Promise(r => setTimeout(r, 80))
  }

  console.log(`[holiday-voucher] הסתיים: ${sent} נשלחו · ${failed} נכשלו`)
  return NextResponse.json({ ok: true, sent, failed, ...skipped, failures: failures.slice(0, 20) })
  }
}
