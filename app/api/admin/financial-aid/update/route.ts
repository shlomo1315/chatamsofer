import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'

export const dynamic = 'force-dynamic'

// שדות פרטי המבקש שהמזכירות רשאית לתקן (רשימה סגורה, כל השאר נדחה)
const EDITABLE_FIELDS = [
  'applicant_name', 'applicant_id_number',
  'applicant_phone', 'applicant_email', 'applicant_address', 'applicant_city',
] as const

export async function POST(request: NextRequest) {
  const staff = await requirePermission('financial_aid', 'edit')
  if (!staff) return forbidden()
  const body = await request.json().catch(() => ({}))
  const id = String(body.id ?? '')
  if (!id) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })

  const fields = (body.fields ?? {}) as Record<string, unknown>
  const update: Record<string, string | null> = {}
  for (const k of EDITABLE_FIELDS) {
    if (!(k in fields)) continue
    const v = String(fields[k] ?? '').trim().slice(0, 200)
    update[k] = v || null
  }
  if (!Object.keys(update).length) return NextResponse.json({ error: 'אין מה לשמור' }, { status: 400 })
  if (update.applicant_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(update.applicant_email)) {
    return NextResponse.json({ error: 'כתובת מייל לא תקינה' }, { status: 400 })
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })

  const { data: before } = await admin.from('financial_aid_requests').select(EDITABLE_FIELDS.join(', ')).eq('id', id).maybeSingle()
  if (!before) return NextResponse.json({ error: 'הבקשה לא נמצאה' }, { status: 404 })

  const { error } = await admin.from('financial_aid_requests')
    .update({ ...update, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) return NextResponse.json({ error: 'שגיאה בשמירה' }, { status: 500 })

  await logActivity(admin, {
    userId: staff.userId,
    action: 'financial_aid_edited',
    entityType: 'financial_aid_request',
    entityId: id,
    details: { before, after: update },
  })
  return NextResponse.json({ ok: true })
}
