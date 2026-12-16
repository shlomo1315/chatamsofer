import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { readAttendState, sendAttend } from '@/lib/matchmaker/conferenceAttend'
import { logActivity } from '@/lib/activityLog'

export const dynamic = 'force-dynamic'

// אישור השתתפות בכינוס: מצב השליחה (GET), ושיחת ניסיון או שליחה לכל הנרשמים (POST). עריכה בלבד.
// 🔴 שליחה לכולם רק עם confirm:true מהמסך, אחרי חלון אישור.
export async function GET() {
  if (!(await requirePermission('matchmaker_grants', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  return NextResponse.json({ state: await readAttendState(db) }, { headers: { 'Cache-Control': 'no-store' } })
}

const bodySchema = z.object({
  confirm: z.literal(true),
  test_phone: z.string().trim().regex(/^05\d{8}$/, 'מספר נייד לא תקין').optional(),
  only_unanswered: z.boolean().optional(),
})

export async function POST(req: NextRequest) {
  const staff = await requirePermission('matchmaker_grants', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'קלט לא תקין' }, { status: 400 })
  const b = parsed.data
  // ⚠️ לא req.nextUrl.origin: מאחורי המאזן זו כתובת פנימית, והמרכזייה צריכה כתובת ציבורית
  const site = (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')
  const res = await sendAttend(db, site, { testPhone: b.test_phone, onlyUnanswered: b.only_unanswered, by: staff.email ?? undefined })
  await logActivity(db, {
    action: 'kenes_attend_send', entityType: 'matchmaker_conference', entityId: null,
    details: { test: !!b.test_phone, only_unanswered: !!b.only_unanswered, ok: res.ok, phones: res.ok ? res.phones : 0, error: res.ok ? null : res.error },
  }).catch(() => {})
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status })
  return NextResponse.json({ ok: true, phones: res.phones, state: await readAttendState(db) })
}
