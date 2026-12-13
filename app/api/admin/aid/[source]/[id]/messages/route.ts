import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient } from '@/lib/apiAuth'
import { sendAidInquiry, isAidSource, type AidStoredFile } from '@/lib/aidInquiry'
import type { MailAttachment } from '@/lib/sendMail'

// שני שרשורי ההתכתבות בכרטסת של מחלקת סיוע: קריאה (לפי ערוץ), שליחה למבקש,
// והוספת קובץ שהתקבל במייל למסמכי הבקשה. ההודעות למנהל נשלחות ב-financial-aid/send.
export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ source: string; id: string }> }
type Channel = 'applicant' | 'manager'

// הרשאה לפי מקור הכרטסת: בקשות סיוע = financial_aid, בקשות אלמנה = widows.
const sectionOf = (source: string) => (source === 'widow_requests' ? 'widows' : 'financial_aid') as 'widows' | 'financial_aid'
const MAX_FILES_BYTES = 15 * 1024 * 1024

export async function GET(request: NextRequest, { params }: Params) {
  const { source, id } = await params
  if (!isAidSource(source)) return NextResponse.json({ error: 'מקור לא תקין' }, { status: 400 })
  const ctx = await requirePermission(sectionOf(source), 'view')
  if (!ctx) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })

  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const { data, error } = await db.from('aid_messages')
    .select('id, channel, direction, body, sender_name, created_at, is_read, attachment_url, attachment_name, attachments')
    .eq('source_table', source).eq('request_id', id)
    .order('created_at', { ascending: true })
  if (error) return NextResponse.json({ error: 'שגיאה בטעינת ההתכתבות' }, { status: 500 })

  // סימון כנקרא רק לערוץ שנפתח בפועל: הלשונית השנייה שומרת את מונה ה"חדש" שלה
  const markRead = request.nextUrl.searchParams.get('read') as Channel | null
  if (markRead === 'applicant' || markRead === 'manager') {
    await db.from('aid_messages').update({ is_read: true })
      .eq('source_table', source).eq('request_id', id).eq('channel', markRead).neq('direction', 'staff').eq('is_read', false)
  }

  return NextResponse.json({ messages: data ?? [] })
}

// שליחה למבקש (עם קבצים), או "הוספה למסמכי הבקשה" של קובץ שהתקבל
export async function POST(request: NextRequest, { params }: Params) {
  const { source, id } = await params
  if (!isAidSource(source)) return NextResponse.json({ error: 'מקור לא תקין' }, { status: 400 })
  const ctx = await requirePermission(sectionOf(source), 'edit')
  if (!ctx) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })

  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  let body: { message?: string; files?: { name?: string; type?: string; b64?: string }[]; addDoc?: { url?: string; name?: string } }
  try { body = await request.json() } catch {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }

  // ── קובץ מההתכתבות → מסמכי הבקשה ──
  if (body.addDoc) {
    if (source !== 'financial_aid_requests') return NextResponse.json({ error: 'לא נתמך בכרטסת זו' }, { status: 400 })
    const url = String(body.addDoc.url ?? '').trim()
    const name = String(body.addDoc.name ?? '').trim().slice(0, 200) || 'מסמך מההתכתבות'
    if (!url) return NextResponse.json({ error: 'חסר קובץ' }, { status: 400 })
    // רק קובץ שבאמת הגיע בשרשור של הבקשה הזו
    const { data: msgs } = await db.from('aid_messages').select('attachment_url, attachments')
      .eq('source_table', source).eq('request_id', id)
    const known = (msgs ?? []).some(m => m.attachment_url === url
      || (Array.isArray(m.attachments) && (m.attachments as AidStoredFile[]).some(f => f?.url === url)))
    if (!known) return NextResponse.json({ error: 'הקובץ לא נמצא בהתכתבות של הבקשה' }, { status: 400 })
    const { data: exists } = await db.from('financial_aid_documents').select('id').eq('request_id', id).eq('file_url', url).maybeSingle()
    if (!exists) {
      const { error } = await db.from('financial_aid_documents').insert({ request_id: id, kind: 'other', file_url: url, file_name: name, label: name.replace(/\.[a-z0-9]{2,5}$/i, '') })
      if (error) return NextResponse.json({ error: 'ההוספה למסמכים נכשלה' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  }

  const text = String(body.message ?? '').trim()
  if (!text) return NextResponse.json({ error: 'ההודעה ריקה' }, { status: 400 })

  // קבצים שהמזכירות צירפה: נשמרים באחסון (לתצוגה בשרשור) ומצורפים למייל
  const mail: MailAttachment[] = []
  const stored: AidStoredFile[] = []
  let total = 0
  for (const f of (Array.isArray(body.files) ? body.files : []).slice(0, 5)) {
    const b64 = String(f?.b64 ?? '')
    if (!b64) continue
    const buf = Buffer.from(b64, 'base64')
    total += buf.length
    if (total > MAX_FILES_BYTES) return NextResponse.json({ error: 'הקבצים גדולים מדי (עד 15MB יחד)' }, { status: 400 })
    const filename = String(f?.name ?? 'קובץ').slice(0, 150)
    const mimeType = String(f?.type ?? '') || 'application/octet-stream'
    const safe = filename.replace(/[^\w.\-]+/g, '_').slice(-80) || 'file'
    const path = `aid-messages/${id}/${Date.now()}_${safe}`
    const { error: upErr } = await db.storage.from('documents').upload(path, buf, { contentType: mimeType, upsert: false })
    if (upErr) return NextResponse.json({ error: 'העלאת הקובץ נכשלה' }, { status: 500 })
    const { data: pub } = db.storage.from('documents').getPublicUrl(path)
    mail.push({ filename, mimeType, contentB64: b64 })
    stored.push({ filename, mimeType, url: pub.publicUrl, size: buf.length })
  }

  const { data: profile } = await db.from('profiles').select('full_name').eq('id', ctx.userId).maybeSingle()
  const res = await sendAidInquiry(db, source, id, text, {
    id: ctx.userId,
    name: String(profile?.full_name ?? '').trim() || 'צוות מחלקת סיוע',
  }, { mail, stored })
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 })
  return NextResponse.json({ ok: true })
}
