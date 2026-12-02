import { NextResponse, type NextRequest } from 'next/server'
import { unauthorized, getServiceClient, requirePermission } from '@/lib/apiAuth'
import { holidayVoucherFor } from '@/lib/holidayVoucherFor'
import { sendFax } from '@/lib/telephony/interaction'
import {
  getFaxMode, setFaxMode, listFaxRequests, getFaxRequest, markFaxRequestSent, type FaxMode,
} from '@/lib/holidayFaxRequests'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// ─────────────────────────────────────────────────────────────────────────────
// בקשות שובר בפקס (שלוחת מקש 5): רשימה, מתג שליחה אוטומטית / רישום בלבד,
// "שליחת פקס עכשיו", "סימון נשלח" והורדת שובר בגרסת פקס (שחור-לבן) ל-PDF.
//
// 🔴 הרשאת distributions: צפייה ל-GET, עריכה לשינויים. ת"ז לא נשמרת ולא מוחזרת.
// ─────────────────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  const staff = await requirePermission('distributions', 'view')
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
    const v = await holidayVoucherFor(db, distId, benId, { fax: true })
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
  return NextResponse.json({ mode, requests })
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('distributions', 'edit')
  if (!staff) return unauthorized()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const body = await request.json().catch(() => ({})) as {
    distribution_id?: string; action?: string; mode?: string; beneficiary_id?: string
  }
  const distId = body.distribution_id
  if (!distId) return NextResponse.json({ error: 'חסר distribution_id' }, { status: 400 })

  if (body.action === 'set_mode') {
    if (body.mode !== 'auto' && body.mode !== 'register') return NextResponse.json({ error: 'מצב לא תקין' }, { status: 400 })
    if (!await setFaxMode(db, distId, body.mode as FaxMode)) return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })
    return NextResponse.json({ ok: true, mode: body.mode })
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
    const v = await holidayVoucherFor(db, distId, benId, { fax: true })
    if (!v.ok) return NextResponse.json({ error: 'לא ניתן להפיק שובר (אין רישום או מוקד)' }, { status: 409 })
    const res = await sendFax({
      to: req.fax, pdfBase64: Buffer.from(v.pdf).toString('base64'), fileName: 'voucher.pdf', ref: v.recipientId,
    })
    if (!res.ok) {
      console.error(`[holiday-fax] send_now failed: ${res.code ?? res.error}`)
      return NextResponse.json({ error: `שליחת הפקס נכשלה: ${res.error}` }, { status: 502 })
    }
    await markFaxRequestSent(db, distId, benId)
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ error: 'פעולה לא מוכרת' }, { status: 400 })
}
