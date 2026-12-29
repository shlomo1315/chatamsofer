import { NextResponse, type NextRequest } from 'next/server'
import { unauthorized, getServiceClient, requirePermission } from '@/lib/apiAuth'
import { holidayVoucherFor } from '@/lib/holidayVoucherFor'
import { loadVoucherSet, maternityFaxPdf, MATERNITY_FAX_SCOPE } from '@/lib/maternityVouchersFor'
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendFax } from '@/lib/telephony/interaction'
import { myfaxConfigured } from '@/lib/fax/myfax'
import { checkFaxDeliveries } from '@/lib/holidayFaxDelivery'
import {
  getFaxMode, setFaxMode, listFaxRequests, getFaxRequest, markFaxRequestSent,
  markFaxRequestSending, markFaxRequestFailed, type FaxMode,
} from '@/lib/holidayFaxRequests'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// ─────────────────────────────────────────────────────────────────────────────
// בקשות שובר בפקס (שלוחת מקש 5): רשימה, מתג שליחה אוטומטית / רישום בלבד,
// "שליחת פקס עכשיו", "סימון נשלח" והורדת שובר בגרסת פקס (שחור-לבן) ל-PDF.
//
// 🔴 הרשאת distributions: צפייה ל-GET, עריכה לשינויים. ת"ז לא נשמרת ולא מוחזרת.
// ─────────────────────────────────────────────────────────────────────────────

// 🔴 בקשות היולדות (distribution_id="maternity") — הרשאת maternity, ולא distributions.
const sectionOf = (distId: string | null | undefined) => (distId === MATERNITY_FAX_SCOPE ? 'maternity' : 'distributions')

/** השובר בגרסת פקס: של החלוקה, או השוברים הזמינים ליולדת. */
async function faxVoucherFor(
  db: SupabaseClient, distId: string, benId: string,
): Promise<{ ok: true; pdf: Uint8Array; recipientId: string } | { ok: false }> {
  if (distId !== MATERNITY_FAX_SCOPE) return holidayVoucherFor(db, distId, benId, { fax: true })
  const set = await loadVoucherSet(db, benId)
  return set ? { ok: true, pdf: await maternityFaxPdf(db, set), recipientId: set.aid.id } : { ok: false }
}

export async function GET(request: NextRequest) {
  const staff = await requirePermission(sectionOf(request.nextUrl.searchParams.get('distribution_id')), 'view')
  if (!staff) return unauthorized()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const sp = request.nextUrl.searchParams
  const distId = sp.get('distribution_id')
  if (!distId) return NextResponse.json({ error: 'חסר distribution_id' }, { status: 400 })

  // הורדת השובר בגרסת פקס, לשליחה ממכשיר הפקס במשרד
  const benId = sp.get('beneficiary_id')
  if (sp.get('pdf') && benId) {
    if (!await getFaxRequest(db, distId, benId)) return NextResponse.json({ error: 'אין בקשה כזו' }, { status: 404 })
    const v = await faxVoucherFor(db, distId, benId)
    if (!v.ok) return NextResponse.json({ error: 'לא ניתן להפיק שובר' }, { status: 409 })
    return new NextResponse(Buffer.from(v.pdf), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="voucher-fax.pdf"',
        'Cache-Control': 'no-store',
      },
    })
  }

  const [mode, requests] = await Promise.all([getFaxMode(db, distId), listFaxRequests(db, distId)])
  return NextResponse.json({ mode, requests, provider: myfaxConfigured() ? 'myfax' : 'technoline' })
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as {
    distribution_id?: string; action?: string; mode?: string; beneficiary_id?: string
  }
  const staff = await requirePermission(sectionOf(body.distribution_id), 'edit')
  if (!staff) return unauthorized()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const distId = body.distribution_id
  if (!distId) return NextResponse.json({ error: 'חסר distribution_id' }, { status: 400 })

  if (body.action === 'set_mode') {
    if (body.mode !== 'auto' && body.mode !== 'register') return NextResponse.json({ error: 'מצב לא תקין' }, { status: 400 })
    if (!await setFaxMode(db, distId, body.mode as FaxMode)) return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })
    return NextResponse.json({ ok: true, mode: body.mode })
  }

  // ── שליחת כל הממתינים: מנה אחת בכל קריאה (המסך קורא שוב עד שנגמר), אחד-אחד ──
  // ⚠️ בקשה שנכשלה MAX_ATTEMPTS פעמים לא נשלחת שוב אוטומטית (מספר שגוי לא יתוקן מעצמו).
  if (body.action === 'send_all') {
    const all = await listFaxRequests(db, distId)
    // ⚠️ שנכשל בעשר הדקות האחרונות — לא עכשיו (תפוס/אין מענה), כדי שהלולאה במסך תסתיים.
    const cutoff = Date.now() - RETRY_AFTER_MS
    const queue = all.filter(r => r.status === 'pending' && (r.attempts ?? 0) < MAX_ATTEMPTS
      && (!r.lastAttemptAt || Date.parse(r.lastAttemptAt) < cutoff))
    // ⚠️ תקציב זמן: ה-ALB חותך בקשה אחרי 60 שניות, ולכן עוצרים אחרי ~25 שניות ומחזירים כמה נשארו.
    const started = Date.now()
    let sent = 0, failed = 0, done = 0
    for (const r of queue.slice(0, BATCH)) {
      if (Date.now() - started > TIME_BUDGET_MS) break
      const out = await sendOne(db, distId, r.beneficiaryId, r.fax)
      if (out.ok) sent++; else failed++
      done++
    }
    // נכשלו נשארים ממתינים (עד MAX_ATTEMPTS) — "remaining" סופר רק את מה שעוד לא נוסה בקריאה הזו.
    return NextResponse.json({ ok: true, sent, failed, remaining: queue.length - done })
  }

  // ── בדיקת מצב מסירה לכל מה שיצא לספק ──
  if (body.action === 'check_status') {
    // ⚠️ אותה פונקציה שרצה אוטומטית כל 5 דקות (instrumentation.ts).
    return NextResponse.json({ ok: true, ...await checkFaxDeliveries(db, distId) })
  }

  const benId = body.beneficiary_id
  if (!benId) return NextResponse.json({ error: 'חסר beneficiary_id' }, { status: 400 })
  const req = await getFaxRequest(db, distId, benId)
  if (!req) return NextResponse.json({ error: 'אין בקשה כזו' }, { status: 404 })

  if (body.action === 'mark_sent') {
    await markFaxRequestSent(db, distId, benId)
    return NextResponse.json({ ok: true })
  }

  if (body.action === 'send_now') {
    if (req.status === 'sent') return NextResponse.json({ error: 'כבר סומן כנשלח' }, { status: 409 })
    if (req.status === 'sending') return NextResponse.json({ error: 'הפקס כבר בשליחה — בדקו מצב' }, { status: 409 })
    const out = await sendOne(db, distId, benId, req.fax)
    if (!out.ok) return NextResponse.json({ error: out.error }, { status: out.status })
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ error: 'פעולה לא מוכרת' }, { status: 400 })
}

const NO_VOUCHER = 'לא ניתן להפיק שובר (אין רישום, מוקד או שובר בתוקף)'
const MAX_ATTEMPTS = 3
const BATCH = 15
const TIME_BUDGET_MS = 25_000
const RETRY_AFTER_MS = 10 * 60_000

/** מפיק שובר ושולח. עם קוד מעקב (MyFax) → "בשליחה"; בלי (טכנוליין) → "נשלח". כשל → נשאר ממתין עם הסיבה. */
async function sendOne(
  db: SupabaseClient, distId: string, benId: string, fax: string,
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const v = await faxVoucherFor(db, distId, benId)
  if (!v.ok) {
    await markFaxRequestFailed(db, distId, benId, NO_VOUCHER, true)
    return { ok: false, error: NO_VOUCHER, status: 409 }
  }
  const res = await sendFax({
    to: fax, pdfBase64: Buffer.from(v.pdf).toString('base64'), fileName: 'voucher.pdf', ref: v.recipientId,
  })
  if (!res.ok) {
    console.error(`[holiday-fax] send failed: ${res.code ?? res.error}`)
    await markFaxRequestFailed(db, distId, benId, res.error, true)
    return { ok: false, error: `שליחת הפקס נכשלה: ${res.error}`, status: 502 }
  }
  const faxCode = typeof res.data.faxCode === 'string' ? res.data.faxCode : ''
  if (faxCode) await markFaxRequestSending(db, distId, benId, faxCode)
  else await markFaxRequestSent(db, distId, benId)
  return { ok: true }
}
