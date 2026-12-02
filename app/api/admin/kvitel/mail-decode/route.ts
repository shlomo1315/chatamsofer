import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { reingestKvitelEmail } from '@/lib/kvitelEmail'
import { decodeFromSaved, decodeFromText, mailPlainText } from '@/lib/kvitelMailDecode'
import { encodeKvitelPayload } from '@/lib/kvitelPayload'
import { MAIL_COLS, isKvitelMail, syncMails, toMessage, type MailRow } from '@/lib/kvitelMailSync'

// עמודת "הפיענוח" בלשונית המייל של הקוויטלעך (MailClient lockDepartment="kvitel").
// GET ?id=<inbound_emails.id> → מה נקלט מהמייל, בערבול (lib/kvitelPayload) בגלל נטפרי.
// POST {id} → קליטה מחדש של מייל אחד (בקשה שעוד לא נשלחה מוחלפת, בלי כפילות).
// POST {all:true, before?} → סנכרון: מיילי קוויטל בלי בקשה נקלטים, מהחדש לישן, מנה קטנה בכל קריאה
//   (פענוח AI לוקח זמן). before = זמן הקבלה של המייל האחרון שנבדק, להמשך מאותו מקום.
// רק מייל קוויטל (התיבה k@, נושא "קויטל", או מייל שכבר נקלט כבקשה): הרשאת kvitel לא פותחת מיילים אחרים.
//
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO_RE = /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:?\d{2})?$/
const noStore = { 'Cache-Control': 'no-store' }

export async function GET(request: NextRequest) {
  const staff = await requirePermission('kvitel', 'view')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const id = request.nextUrl.searchParams.get('id') ?? ''
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'מזהה מייל לא תקין' }, { status: 400, headers: noStore })

  const { data: mail } = await db.from('inbound_emails')
    .select('id, message_id, from_email, to_email, department, subject, plain_text, html').eq('id', id).maybeSingle()
  if (!mail) return NextResponse.json({ error: 'המייל לא נמצא' }, { status: 404, headers: noStore })

  const { data: saved } = mail.message_id
    ? await db.from('kvitel_requests')
      .select('id, status, note, contact_name, contact_phone, contact_email, kvitel_request_lines(id, name, relation, parent_name, request_type, request_note, flagged, flag_reason, position)')
      .eq('channel', 'email').eq('source_ref', mail.message_id).maybeSingle()
    : { data: null }

  const subject = String(mail.subject ?? '')
  if (!saved && !isKvitelMail(mail)) return forbidden()

  const result = saved
    ? decodeFromSaved(saved, saved.kvitel_request_lines ?? [])
    : decodeFromText(subject, mailPlainText(mail.plain_text, mail.html))
  result.canEdit = !!(await requirePermission('kvitel', 'edit'))
  return NextResponse.json(encodeKvitelPayload(result), { headers: noStore })
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('kvitel', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const body = await request.json().catch(() => null) as { id?: unknown; all?: unknown; before?: unknown } | null
  if (body?.all === true) {
    const before = typeof body.before === 'string' && ISO_RE.test(body.before) ? body.before : null
    return NextResponse.json(await syncMails(db, before), { headers: noStore })
  }

  const id = typeof body?.id === 'string' ? body.id : ''
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'מזהה מייל לא תקין' }, { status: 400, headers: noStore })
  const { data: mail } = await db.from('inbound_emails').select(MAIL_COLS).eq('id', id).maybeSingle<MailRow>()
  if (!mail) return NextResponse.json({ error: 'המייל לא נמצא' }, { status: 404, headers: noStore })
  if (!mail.message_id) return NextResponse.json({ error: 'למייל אין מזהה, ולכן אי אפשר לקלוט אותו' }, { status: 400, headers: noStore })
  if (!isKvitelMail(mail)) {
    const { count } = await db.from('kvitel_requests').select('id', { count: 'exact', head: true })
      .eq('channel', 'email').eq('source_ref', mail.message_id)
    if (!count) return forbidden()
  }

  try {
    const res = await reingestKvitelEmail(db, await toMessage(db, mail))
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.noNames ? 422 : 409, headers: noStore })
    return NextResponse.json(res, { headers: noStore })
  } catch (e) {
    console.error('[kvitel-mail] reingest failed:', e)
    return NextResponse.json({ error: 'הקליטה נכשלה' }, { status: 500, headers: noStore })
  }
}

