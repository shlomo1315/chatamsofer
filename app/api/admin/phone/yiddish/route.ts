import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff } from '@/lib/apiAuth'
import { YiddishFailure, isYiddishSource, listYiddish, revertMessage } from '@/lib/telephony/yiddish'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }

// ⚠️ אין middleware בפרויקט — כל ראוט מגן על עצמו.

/** היידיש השמור לנוסחים של מקור אחד. */
export async function GET(request: NextRequest) {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403, headers: NO_STORE })
  const source = request.nextUrl.searchParams.get('source')
  if (!isYiddishSource(source)) return NextResponse.json({ error: 'מקור לא מוכר' }, { status: 400, headers: NO_STORE })
  try {
    return NextResponse.json({ entries: await listYiddish(source) }, { headers: NO_STORE })
  } catch (e) {
    const f = e instanceof YiddishFailure ? e : new YiddishFailure('שגיאה', 500)
    return NextResponse.json({ error: f.message }, { status: f.status, headers: NO_STORE })
  }
}

/** "חזרה לעברית". */
export async function DELETE(request: NextRequest) {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  const source = request.nextUrl.searchParams.get('source')
  const key = request.nextUrl.searchParams.get('key') ?? ''
  if (!isYiddishSource(source)) return NextResponse.json({ error: 'מקור לא מוכר' }, { status: 400 })
  try {
    await revertMessage(source, key)
    return NextResponse.json({ ok: true })
  } catch (e) {
    const f = e instanceof YiddishFailure ? e : new YiddishFailure('שגיאה', 500)
    return NextResponse.json({ error: f.message }, { status: f.status })
  }
}
