import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff } from '@/lib/apiAuth'
import { YiddishFailure, isYiddishSource, translateMessage } from '@/lib/telephony/yiddish'

export const dynamic = 'force-dynamic'
export const maxDuration = 90

// מתרגם ליידיש את הנוסח העברי השמור. לא שומר כלום — הקו לא משתנה עד "יצירת הקול".
export async function POST(request: NextRequest) {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  let body: { source?: unknown; key?: unknown }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }
  if (!isYiddishSource(body.source) || typeof body.key !== 'string') return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  try {
    return NextResponse.json({ yiddish: await translateMessage(body.source, body.key) })
  } catch (e) {
    const f = e instanceof YiddishFailure ? e : new YiddishFailure('התרגום לא הצליח — נא לנסות שוב', 500)
    return NextResponse.json({ error: f.message }, { status: f.status })
  }
}
