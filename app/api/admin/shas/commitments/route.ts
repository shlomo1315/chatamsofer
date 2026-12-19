import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { cancelCommitment } from '@/lib/shas/data'
import { isUuid } from '@/lib/shas/admin'

// חלוקת הש"ס — התחייבויות (דפים שלומד קיבל על עצמו).
// 🔴 החלטת שלמה 18.12: אין שיוך דפים ממסך הניהול. הרישום רק בטלפון ובנדרים — POST חסום גם בפנייה ישירה.
// DELETE ?id=<commitmentId>&reason=<סיבה>&note=<פירוט> → ביטול (מסומן, לא נמחק). סיבה חובה; נרשם ביומן.
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const ADMIN_ASSIGN_BLOCKED = 'שיוך דפים נעשה בטלפון או בנדרים בלבד'

export async function POST() {
  if (!(await requirePermission('shas', 'edit'))) return forbidden()
  return NextResponse.json({ error: ADMIN_ASSIGN_BLOCKED }, { status: 403 })
}

export async function DELETE(request: NextRequest) {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const sp = request.nextUrl.searchParams
  const id = sp.get('id')
  if (!isUuid(id)) return NextResponse.json({ error: 'התחייבות לא תקינה' }, { status: 400 })
  const reason = (sp.get('reason') ?? '').trim().slice(0, 120)
  if (!reason) return NextResponse.json({ error: 'יש לבחור סיבה לביטול' }, { status: 400 })
  const note = (sp.get('note') ?? '').trim().slice(0, 500)

  const ok = await cancelCommitment(db, { id, by: staff.email ?? staff.userId, source: 'admin', reason, note: note || null })
  if (!ok) return NextResponse.json({ error: 'ההתחייבות לא נמצאה או שכבר בוטלה' }, { status: 404 })

  await logActivity(db, {
    userId: staff.userId, action: 'shas_commitment_cancel', entityType: 'shas_commitment', entityId: id, details: { reason },
  })
  return NextResponse.json({ ok: true })
}
