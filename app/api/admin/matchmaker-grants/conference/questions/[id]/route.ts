import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { QUESTION_COLS, questionPatchSchema } from '@/lib/matchmaker/conference'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

export async function PATCH(request: NextRequest, { params }: Ctx) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'מזהה לא תקין' }, { status: 400 })
  const parsed = questionPatchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'קלט לא תקין' }, { status: 400 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { data, error } = await db.from('matchmaker_conference_questions').update(parsed.data).eq('id', id).select(QUESTION_COLS).maybeSingle()
  if (error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'השאלה לא נמצאה' }, { status: 404 })
  return NextResponse.json({ question: data })
}

// מחיקת שאלה: התשובות הקיימות נשארות בנרשמים, אבל לא יוצגו בלי השאלה. מומלץ לבטל (פעילה=לא) במקום למחוק.
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const { id } = await params
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'מזהה לא תקין' }, { status: 400 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { error } = await db.from('matchmaker_conference_questions').delete().eq('id', id)
  if (error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
