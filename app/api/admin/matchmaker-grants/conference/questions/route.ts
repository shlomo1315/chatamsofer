import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { QUESTION_COLS, questionSchema } from '@/lib/matchmaker/conference'

export const dynamic = 'force-dynamic'

// הוספת שאלה. עריכה: הרשאת edit.
export async function POST(request: NextRequest) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const parsed = questionSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'קלט לא תקין' }, { status: 400 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  let position = parsed.data.position
  if (position === undefined) {
    const { data } = await db.from('matchmaker_conference_questions').select('position').order('position', { ascending: false }).limit(1)
    position = (data?.[0]?.position ?? 0) + 1
  }
  const { data, error } = await db.from('matchmaker_conference_questions').insert({ ...parsed.data, position }).select(QUESTION_COLS).single()
  if (error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  return NextResponse.json({ question: data })
}
