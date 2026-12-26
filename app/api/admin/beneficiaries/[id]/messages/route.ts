import { NextResponse, type NextRequest } from 'next/server'
import { allowedMailboxKeys, getServiceClient, requirePermission } from '@/lib/apiAuth'
import { OUTGOING_TABLE, callAddress } from '@/lib/outgoingLog'
import { mergeMessages, type AutoRow, type EventRow, type OutRow, type SentRow } from '@/lib/familyMessages'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }
const LIMIT = 200

// כל ההודעות שיצאו למשפחה: שיחות לפי מספרי הטלפון שבכרטיס, ומיילים לפי הכתובת.
// ⚠️ מיילים מוצגים רק מהתיבות שהמשתמש רשאי לראות, כמו במסך הדואר.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePermission('beneficiaries', 'view')
  if (!staff) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403, headers: NO_STORE })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500, headers: NO_STORE })
  const { id } = await params

  const { data: ben, error } = await db.from('beneficiaries').select('*').eq('id', id).maybeSingle()
  if (error || !ben) return NextResponse.json({ error: 'המשפחה לא נמצאה' }, { status: 404, headers: NO_STORE })

  const phones = [...new Set([ben.phone, ben.phone2, ben.spouse_phone].map(p => callAddress(String(p ?? ''))).filter(p => p.length >= 9))]
  const rawMail = String(ben.email ?? '').trim()
  const mails = rawMail.includes('@') ? [...new Set([rawMail, rawMail.toLowerCase()])] : []
  const boxes = allowedMailboxKeys(staff)
  const mayMail = mails.length > 0 && (boxes === null || boxes.length > 0)

  const out = (channel: 'call' | 'email', list: string[]) => {
    let q = db.from(OUTGOING_TABLE).select('id, channel, address, kind, body, ok, error, source, created_at').eq('channel', channel).in('address', list)
    if (channel === 'email' && boxes) q = q.in('source', boxes)
    return q.order('created_at', { ascending: false }).limit(LIMIT)
  }
  let sentQ = db.from('sent_emails').select('id, to_email, subject, resend_id, sent_at, scheduled_at').in('to_email', mails)
  if (boxes) sentQ = sentQ.in('department', boxes)

  const none = { data: [], error: null }
  const [calls, failed, sent, auto] = await Promise.all([
    phones.length ? out('call', phones) : none,
    mayMail ? out('email', mails.map(m => m.toLowerCase())) : none,
    mayMail ? sentQ.order('sent_at', { ascending: false }).limit(LIMIT) : none,
    mayMail && boxes === null ? db.from('auto_reply_log').select('id, to_email, subject, created_at').in('to_email', mails).order('created_at', { ascending: false }).limit(LIMIT) : none,
  ])
  // כשל בשליפת הדואר אינו "לא נשלח מייל": מוחזרת שגיאה ולא רשימה חסרה.
  if (sent.error) return NextResponse.json({ error: 'טעינת המיילים נכשלה' }, { status: 500, headers: NO_STORE })
  // טבלת הרישום עוד לא הוקמה, או כשל אחר: המיילים מוצגים, והמסך אומר שהשיחות לא נטענו.
  const callsMissing = !!(calls.error || failed.error)
  if (callsMissing) console.error('[family-messages]', (calls.error ?? failed.error)?.message)

  const sentRows = (sent.data ?? []) as SentRow[]
  const ids = sentRows.map(r => r.resend_id).filter((x): x is string => !!x)
  const events: EventRow[] = []
  for (let i = 0; i < ids.length; i += 50) {
    const { data } = await db.from('email_events').select('resend_id, event_type').in('resend_id', ids.slice(i, i + 50)).limit(1000)
    events.push(...((data ?? []) as EventRow[]))
  }

  return NextResponse.json({
    messages: mergeMessages({
      out: [...(calls.data ?? []), ...(failed.data ?? [])] as OutRow[], sent: sentRows, events, auto: (auto.data ?? []) as AutoRow[],
    }),
    callsMissing, phones, email: rawMail || null, mailHidden: mails.length > 0 && !mayMail,
  }, { headers: NO_STORE })
}
