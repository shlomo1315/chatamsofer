import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { trackGilyonDelivery } from '@/lib/gilyonotBounces'
import { isSnsUrl, mapSesEvent, verifySns, type SnsMessage } from '@/lib/sesEvents'

// דיווחי מסירה מ-Amazon SES דרך SNS. נכשל-סגור: בלי SES_SNS_TOPIC_ARN או בלי חתימה תקינה, הכול נדחה.
export const dynamic = 'force-dynamic'

const MAX_BODY = 512 * 1024 // הודעת SNS מוגבלת ל-256KB
const RETRY_WINDOW_MS = 5 * 60_000

/** הנתיב ציבורי: קוראים עד התקרה בלבד, עוד לפני האימות. */
async function readLimited(request: NextRequest): Promise<string | null> {
  const reader = request.body?.getReader()
  if (!reader) return ''
  const chunks: Uint8Array[] = []
  for (let size = 0; ;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks).toString('utf8')
    if ((size += value.length) > MAX_BODY) { await reader.cancel().catch(() => {}); return null }
    chunks.push(value)
  }
}

export async function POST(request: NextRequest) {
  const topic = process.env.SES_SNS_TOPIC_ARN
  if (!topic) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const raw = await readLimited(request)
  if (raw === null) return NextResponse.json({ error: 'too large' }, { status: 413 })
  let msg: SnsMessage
  try { msg = JSON.parse(raw) } catch { return NextResponse.json({ error: 'bad json' }, { status: 400 }) }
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
  // 503 = SNS ינסה שוב: תקלת מסד, או דיווח שהקדים את שמירת המזהה. מייל ניסיון אין לו שורה, ולכן אחרי 5 דקות מפסיקים
  try {
    const known = await trackGilyonDelivery(db, ev.id, ev.type, ev.data)
    if (!known && Date.now() - Date.parse(msg.Timestamp ?? '') < RETRY_WINDOW_MS) return NextResponse.json({ error: 'not found yet' }, { status: 503 })
  } catch (e) {
    console.error('[ses-events]', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'db' }, { status: 503 })
  }
  return NextResponse.json({ ok: true })
}
