// הגשת הקלטות המערכת של רישום הכנס לטכנוליין (fileLink). ציבורי בכוונה: אלה ההודעות של המרכזיה
// עצמן ולא נתוני אנשים, והשם כולל סיומת אקראית. ⚠️ אין middleware בפרויקט.
import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { VOICES_BUCKET, VOICES_DIR, VOICE_FILE_RE } from '@/lib/matchmaker/conferenceVoices'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  const { name } = await ctx.params
  if (!VOICE_FILE_RE.test(name)) return new NextResponse(null, { status: 404 })
  const db = getServiceClient()
  if (!db) return new NextResponse(null, { status: 500 })
  const { data } = await db.storage.from(VOICES_BUCKET).download(`${VOICES_DIR}/${name}`)
  if (!data) return new NextResponse(null, { status: 404 })
  return new NextResponse(await data.arrayBuffer(), {
    headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'public, max-age=31536000, immutable' },
  })
}
