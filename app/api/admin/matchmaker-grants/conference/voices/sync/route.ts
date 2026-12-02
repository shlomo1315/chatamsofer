// יצירת ההקלטות החסרות בקול המשובט והעלאת כל ההקלטות לטכנוליין, בלחיצה מהמסך. עריכה בלבד.
// גוף אופציונלי { ext }: מזהה השלוחה בטכנוליין, כדי להעלות מיד בלי לחכות לשיחה הראשונה.
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden } from '@/lib/apiAuth'
import { syncConferenceVoices } from '@/lib/matchmaker/conferenceVoiceSync'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(request: NextRequest) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const body = await request.json().catch(() => null) as { ext?: unknown } | null
  const ext = typeof body?.ext === 'string' ? body.ext.trim() : ''
  if (ext && !/^\d{1,12}$/.test(ext)) return NextResponse.json({ ok: false, error: 'מזהה השלוחה הוא מספר בלבד' }, { status: 400 })
  const r = await syncConferenceVoices(ext || undefined)
  if (r.skipped === 'locked') return NextResponse.json({ ...r, ok: false, error: 'פעולה דומה כבר רצה. נסו שוב בעוד דקה' }, { status: 409 })
  return NextResponse.json(r, { status: r.ok ? 200 : 502 })
}
