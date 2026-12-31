import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff } from '@/lib/apiAuth'
import { YiddishFailure, isYiddishSource, voiceMessage } from '@/lib/telephony/yiddish'

export const dynamic = 'force-dynamic'
// בפעם הראשונה השירות מוריד את המודלים (כ-570MB) — יכול לקחת כמה דקות.
export const maxDuration = 600

// יוצר את הקול ביידיש מהנוסח שנשלח, שומר אותו ליד הקלטות הקו, ומעלה לשלוחה.
export async function POST(request: NextRequest) {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  let body: { source?: unknown; key?: unknown; yiddish?: unknown }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }
  if (!isYiddishSource(body.source) || typeof body.key !== 'string' || typeof body.yiddish !== 'string') {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }
  try {
    return NextResponse.json({ ok: true, ...(await voiceMessage(body.source, body.key, body.yiddish)) })
  } catch (e) {
    const f = e instanceof YiddishFailure ? e : new YiddishFailure('יצירת הקול לא הצליחה — נא לנסות שוב', 500)
    if (!(e instanceof YiddishFailure)) console.error('[yiddish/voice]', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: f.message }, { status: f.status })
  }
}
