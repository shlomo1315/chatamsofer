import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { mailPlainText } from '@/lib/kvitelMailDecode'
import { encodeKvitelPayload } from '@/lib/kvitelPayload'
import { mailboxLabel, messageIdOf } from '@/lib/kvitelSource'

// המייל המקורי של בקשת מייל, לחלונית ההשוואה בלשונית "הבקשות" (מאת, אל, נושא, תוכן מלא).
// GET ?id=<kvitel_requests.id> → המייל שממנו נקלטה הבקשה, בערבול (lib/kvitelPayload) בגלל נטפרי.
// מחזיר רק מייל שמקושר לבקשה (source_ref): הרשאת kvitel לא פותחת מיילים אחרים.
//
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const noStore = { 'Cache-Control': 'no-store' }

export interface KvitelRequestMail {
  from: string; to: string; mailbox: string; subject: string; text: string; receivedAt: string
}

export async function GET(request: NextRequest) {
  const staff = await requirePermission('kvitel', 'view')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const id = request.nextUrl.searchParams.get('id') ?? ''
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'מזהה בקשה לא תקין' }, { status: 400, headers: noStore })

  const { data: req } = await db.from('kvitel_requests').select('channel, source_ref').eq('id', id).maybeSingle()
  const messageId = req?.channel === 'email' ? messageIdOf(req.source_ref) : null
  if (!messageId) return NextResponse.json({ error: 'לבקשה הזו אין מייל מקורי' }, { status: 404, headers: noStore })

  const { data: mail } = await db.from('inbound_emails')
    .select('from_email, from_name, to_email, department, subject, plain_text, html, received_at')
    .eq('message_id', messageId).maybeSingle()
  if (!mail) return NextResponse.json({ error: 'המייל המקורי לא נמצא' }, { status: 404, headers: noStore })

  const from = mail.from_name ? `${mail.from_name} <${mail.from_email ?? ''}>` : String(mail.from_email ?? '')
  const out: KvitelRequestMail = {
    from, to: String(mail.to_email ?? ''), mailbox: mailboxLabel(mail), subject: String(mail.subject ?? ''),
    text: mailPlainText(mail.plain_text, mail.html), receivedAt: mail.received_at,
  }
  return NextResponse.json(encodeKvitelPayload(out), { headers: noStore })
}
