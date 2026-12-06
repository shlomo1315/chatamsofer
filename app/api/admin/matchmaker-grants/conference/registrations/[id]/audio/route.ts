import { NextResponse, type NextRequest } from 'next/server'
import { z } from 'zod'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { REG_COLS, type ConfRegistration } from '@/lib/matchmaker/conference'
import { loadAudio } from '@/lib/matchmaker/conferenceTranscribe'
import { scrambleBytes, DOC_CIPHER_ID } from '@/lib/docCipher'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
type Ctx = { params: Promise<{ id: string }> }

// הקלטת השם או העיר של נרשם, להאזנה במסך.
// 🔴 JSON מעורבל ולא קובץ אודיו: נטפרי חוסם תגובה שנראית כקובץ (כמו בפניות היריד, lib/docCipher).
// הקובץ נמצא לפי השורה במסד, לא לפי נתיב מהדפדפן.
export async function GET(request: NextRequest, { params }: Ctx) {
  if (!(await requirePermission('matchmaker_grants', 'view'))) return forbidden()
  const { id } = await params
  const kind = request.nextUrl.searchParams.get('kind')
  if (!z.string().uuid().safeParse(id).success || (kind !== 'name' && kind !== 'city')) {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { data } = await db.from('matchmaker_conference_registrations').select(REG_COLS).eq('id', id).maybeSingle()
  if (!data) return NextResponse.json({ error: 'הנרשם לא נמצא' }, { status: 404 })
  const audio = await loadAudio(db, data as unknown as ConfRegistration, kind)
  if (!audio) return NextResponse.json({ error: 'ההקלטה לא נמצאה' }, { status: 404 })
  const scrambled = scrambleBytes(new Uint8Array(audio))
  return NextResponse.json(
    { contentType: 'audio/mpeg', enc: DOC_CIPHER_ID, data: Buffer.from(scrambled).toString('base64') },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
