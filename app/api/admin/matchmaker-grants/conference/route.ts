import { NextResponse } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { QUESTION_COLS } from '@/lib/matchmaker/conference'

export const dynamic = 'force-dynamic'

// הנרשמים לכנס (טלפון) והשאלות. צפייה: כל מי שיש לו גישה למחלקת השדכנים.
export async function GET() {
  if (!(await requirePermission('matchmaker_grants', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const [q, r] = await Promise.all([
    db.from('matchmaker_conference_questions').select(QUESTION_COLS).order('position').order('seq'),
    db.from('matchmaker_conference_registrations').select('id, phone, answers, completed, created_at, updated_at')
      .order('created_at', { ascending: false }).limit(5000),
  ])
  if (q.error || r.error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  return NextResponse.json({ questions: q.data ?? [], registrations: r.data ?? [] }, { headers: { 'Cache-Control': 'no-store' } })
}
