import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { holidayVoucherFor } from '@/lib/holidayVoucherFor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

// ─────────────────────────────────────────────────────────────────────────────
// הורדת השובר מהקישור שבמייל (06.12) — נרשמת כ"הורדה" בטבלת הנרשמים.
// ?v=color | bw. ⚠️ ציבורי בכוונה: הקישור נמצא רק במייל של המשפחה, והמזהה
// הוא UUID של שורת הנמען. רק אחרי שהמייל נשלח (email_sent_at).
// ⚠️ octet-stream + attachment: נטפרי חוסמת תגובות application/pdf.
// ─────────────────────────────────────────────────────────────────────────────
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail = (msg: string, status = 404) =>
  new NextResponse(`<!DOCTYPE html><html dir="rtl" lang="he"><meta charset="UTF-8"/><body style="font-family:Arial;text-align:center;padding:40px;">${msg}</body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!UUID.test(id)) return fail('הקישור אינו תקין')
  const db = getServiceClient()
  if (!db) return fail('שגיאת שרת', 500)
  const { data } = await db.from('distribution_recipients')
    .select('distribution_id, beneficiary_id, email_sent_at').eq('id', id).maybeSingle()
  const rec = data as { distribution_id: string; beneficiary_id: string; email_sent_at: string | null } | null
  if (!rec?.email_sent_at) return fail('השובר אינו זמין בקישור זה. ניתן להוריד אותו מהאזור האישי באתר.')
  const color = req.nextUrl.searchParams.get('v') !== 'bw'
  const v = await holidayVoucherFor(db, rec.distribution_id, rec.beneficiary_id, { color })
  if (!v.ok) return fail('השובר אינו זמין כעת. ניתן לפנות למשרד.')
  const { error } = await db.rpc('voucher_mail_track', { p_recipient: id, p_kind: 'download' })
  if (error) console.error('[track/voucher] download:', error.message)
  const name = color ? 'שובר-צבעוני.pdf' : 'שובר-שחור-לבן.pdf'
  return new NextResponse(Buffer.from(v.pdf), {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="voucher-${color ? 'color' : 'bw'}.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'no-store',
    },
  })
}
