import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { trackGilyonDelivery } from '@/lib/gilyonotBounces'
import { isSnsUrl, mapSesEvent, verifySns, type SnsMessage } from '@/lib/sesEvents'

// דיווחי מסירה מ-Amazon SES דרך SNS. נכשל-סגור: בלי SES_SNS_TOPIC_ARN או בלי חתימה תקינה, הכול נדחה.
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const topic = process.env.SES_SNS_TOPIC_ARN
  if (!topic) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  let msg: SnsMessage
  try { msg = JSON.parse(await request.text()) } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }) }
  if (!msg || typeof msg !== 'object' || !(await verifySns(msg, topic))) return NextResponse.json({ error: 'invalid signature' }, { status: 401 })

  if (msg.Type === 'SubscriptionConfirmation') {
    if (!isSnsUrl(msg.SubscribeURL)) return NextResponse.json({ error: 'bad url' }, { status: 400 })
    const res = await fetch(msg.SubscribeURL!, { redirect: 'error', signal: AbortSignal.timeout(10_000) }).catch(() => null)
    console.log('[ses-events] אישור מנוי SNS:', res?.status ?? 'נכשל')
    return NextResponse.json({ ok: !!res?.ok }, { status: res?.ok ? 200 : 502 })
  }
  if (msg.Type !== 'Notification') return NextResponse.json({ ok: true })

  let ev: ReturnType<typeof mapSesEvent> = null
  try { ev = mapSesEvent(JSON.parse(msg.Message ?? '')) } catch { /* הודעת הבדיקה של SES אינה JSON */ }
  if (!ev) return NextResponse.json({ ok: true, skipped: true })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'server' }, { status: 503 })
  await trackGilyonDelivery(db, ev.id, ev.type, ev.data)
  return NextResponse.json({ ok: true })
}
