import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { REG_COLS } from '@/lib/matchmaker/conference'
import { isTranscribing, kickConferenceTranscribe, transcribeMany } from '@/lib/matchmaker/conferenceTranscribe'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const bodySchema = z.object({ id: z.string().uuid().optional() })

// תמלול ב-ElevenLabs:
//   { id }  — נרשם אחד מחדש (ממתינים לתוצאה ומחזירים את השורה). תיקון ידני של המשרד לא נדרס.
//   {}      — כל מי שעוד לא תומלל, כולל תקלות קודמות. ברקע; המסך מתעדכן מעצמו.
export async function POST(request: NextRequest) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const parsed = bodySchema.safeParse(await request.json().catch(() => ({})))
  if (!parsed.success) return NextResponse.json({ error: 'קלט לא תקין' }, { status: 400 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  if (!parsed.data.id) {
    kickConferenceTranscribe({ includeErrors: true })
    return NextResponse.json({ started: true, transcribing: isTranscribing() })
  }
  try {
    await transcribeMany(db, { ids: [parsed.data.id] })
  } catch {
    return NextResponse.json({ error: 'התמלול נכשל. נסו שוב בעוד רגע' }, { status: 502 })
  }
  const { data } = await db.from('matchmaker_conference_registrations').select(REG_COLS).eq('id', parsed.data.id).maybeSingle()
  if (!data) return NextResponse.json({ error: 'הנרשם לא נמצא' }, { status: 404 })
  return NextResponse.json({ registration: data })
}
