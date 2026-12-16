import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { cleanMotherPatch, MOTHER_FIELDS } from '@/lib/maternityMotherEdit'

export const dynamic = 'force-dynamic'

// 🔴 17.12.2026 (שלמה): המזכירות מתקנות את פרטי הקשר של היולדת מדף עריכת היולדת.
// מספיקה עריכה ביולדות (או בצאצאים). רק השדות של lib/maternityMotherEdit.
export async function POST(request: NextRequest) {
  const staff = await requirePermission('maternity', 'edit') ?? await requirePermission('beneficiaries', 'edit')
  if (!staff) return forbidden('אין הרשאת עריכה ביולדות')
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const body = await request.json().catch(() => ({})) as { aidId?: unknown; patch?: unknown }
  const aidId = typeof body.aidId === 'string' ? body.aidId : ''
  if (!/^[0-9a-f-]{36}$/i.test(aidId)) return NextResponse.json({ error: 'תיק לא תקין' }, { status: 400 })
  const clean = cleanMotherPatch(body.patch)
  if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 })

  const { data: aid } = await admin.from('maternity_aids').select('beneficiary_id').eq('id', aidId).maybeSingle()
  const benId = (aid as { beneficiary_id?: string | null } | null)?.beneficiary_id
  if (!benId) return NextResponse.json({ error: 'התיק אינו משויך לכרטסת' }, { status: 404 })

  const { data: before } = await admin.from('beneficiaries').select(MOTHER_FIELDS.join(', ')).eq('id', benId).maybeSingle()
  const { error } = await admin.from('beneficiaries')
    .update({ ...clean.patch, updated_at: new Date().toISOString() }).eq('id', benId)
  if (error) return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })

  await logActivity(admin, {
    userId: staff.userId, action: 'maternity_mother_details_updated', entityType: 'beneficiary', entityId: benId,
    details: { aid_id: aidId, before: before ?? null, after: clean.patch },
  })
  return NextResponse.json({ ok: true })
}
