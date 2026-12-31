import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff } from '@/lib/apiAuth'
import { YiddishFailure, isYiddishSource, listenParts } from '@/lib/telephony/yiddish'
import { joinPhoneWavs } from '@/lib/telephony/wav'

export const dynamic = 'force-dynamic'

// "האזנה": הקול ביידיש של נוסח, כקובץ אחד (שקט קצר במקום המשתנים).
export async function GET(request: NextRequest) {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  const source = request.nextUrl.searchParams.get('source')
  const key = request.nextUrl.searchParams.get('key') ?? ''
  if (!isYiddishSource(source)) return NextResponse.json({ error: 'מקור לא מוכר' }, { status: 400 })
  try {
    const wav = joinPhoneWavs(await listenParts(source, key))
    return new NextResponse(Buffer.from(wav), { headers: { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store' } })
  } catch (e) {
    const f = e instanceof YiddishFailure ? e : new YiddishFailure('שגיאה', 500)
    return NextResponse.json({ error: f.message }, { status: f.status })
  }
}
