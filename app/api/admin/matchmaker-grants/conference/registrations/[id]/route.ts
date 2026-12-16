import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { REG_COLS as COLS, registrationPatchSchema } from '@/lib/matchmaker/conference'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

// עריכת נרשם: נייד, שם ועיר בכתב, ואישור (approve) — שהשם והעיר נבדקו מול ההקלטה.
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const staff = await requirePermission('matchmaker_grants', 'edit')
  if (!staff) return forbidden()
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'מזהה לא תקין' }, { status: 400 })
  const parsed = registrationPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'קלט לא תקין' }, { status: 400 })
  const { approve, attend, ...fields } = parsed.data
  const update: Record<string, unknown> = { ...fields, updated_at: new Date().toISOString() }
  // אישור השתתפות שעודכן במשרד (שיחה טלפונית וכד')
  if (attend !== undefined) {
    update.attend = attend
    update.attend_at = attend ? new Date().toISOString() : null
    update.attend_via = attend ? 'admin' : ''
  }
  if (approve === true) { update.reviewed_at = new Date().toISOString(); update.reviewed_by = staff.email ?? '' }
  if (approve === false) { update.reviewed_at = null; update.reviewed_by = '' }
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { data, error } = await db.from('matchmaker_conference_registrations')
    .update(update).eq('id', id).select(COLS).maybeSingle()
  if (error?.code === '23505') return NextResponse.json({ error: 'המספר הזה כבר רשום' }, { status: 409 })
  if (error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'הנרשם לא נמצא' }, { status: 404 })
  return NextResponse.json({ registration: data })
}

export async function DELETE(_request: NextRequest, { params }: Ctx) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'מזהה לא תקין' }, { status: 400 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { error } = await db.from('matchmaker_conference_registrations').delete().eq('id', id)
  if (error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
