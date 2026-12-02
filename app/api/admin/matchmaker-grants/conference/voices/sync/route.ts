// יצירת ההקלטות החסרות בקול המשובט והעלאת כל ההקלטות לטכנוליין, בלחיצה מהמסך. עריכה בלבד.
import { NextResponse } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { syncConferenceVoices } from '@/lib/matchmaker/conferenceVoiceSync'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST() {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const r = await syncConferenceVoices()
  if (r.skipped === 'locked') return NextResponse.json({ ...r, ok: false, error: 'פעולה דומה כבר רצה. נסו שוב בעוד דקה' }, { status: 409 })
  return NextResponse.json(r, { status: r.ok ? 200 : 502 })
}
