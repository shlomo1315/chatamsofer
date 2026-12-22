import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import {
  ALLOWED_TYPES, ATTACH_DIR, MAX_FILE_MB, fitsInMail, parseAttachments, safeFileName, totalBytes,
} from '@/lib/newsletter/attachments'

// קבצים מצורפים לקמפיין: העלאה (POST, טופס עם file) ומחיקה (DELETE ?path=).
// הפרטים ב-lib/newsletter/attachments.ts.
export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function loadDraft(db: NonNullable<ReturnType<typeof getServiceClient>>, id: string) {
  const { data } = await db.from('campaigns').select('status, attachments').eq('id', id).maybeSingle()
  if (!data) return { error: NextResponse.json({ error: 'הקמפיין לא נמצא' }, { status: 404 }) }
  if (['sending', 'sent'].includes(String(data.status))) {
    return { error: NextResponse.json({ error: 'לא ניתן לשנות קבצים בקמפיין שכבר נשלח' }, { status: 400 }) }
  }
  return { atts: parseAttachments(data.attachments) }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('newsletter', 'edit')
  if (!ctx || ctx instanceof NextResponse) return forbidden()

  const { id } = await params
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const cur = await loadDraft(db, id)
  if (cur.error) return cur.error

  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || !file.size) return NextResponse.json({ error: 'בחרו קובץ' }, { status: 400 })
  const ext = ALLOWED_TYPES[file.type]
  if (!ext) return NextResponse.json({ error: 'סוג קובץ לא נתמך. אפשר PDF, Word או תמונה.' }, { status: 400 })
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    return NextResponse.json({ error: `הקובץ גדול מדי (עד ${MAX_FILE_MB}MB)` }, { status: 400 })
  }
  if (!fitsInMail(totalBytes(cur.atts!) + file.size)) {
    return NextResponse.json({ error: 'כל הקבצים יחד גדולים מדי למייל אחד (המגבלה כ-30MB). כווצו או הסירו קובץ.' }, { status: 400 })
  }

  const path = `${ATTACH_DIR}${id}/${Date.now()}.${ext}`
  const { error: upErr } = await db.storage.from('documents')
    .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: false })
  if (upErr) {
    console.error('[newsletter] העלאת קובץ מצורף נכשלה:', upErr.message)
    return NextResponse.json({ error: 'העלאת הקובץ נכשלה' }, { status: 500 })
  }

  const attachments = [...cur.atts!, { path, name: safeFileName(file.name || 'קובץ', ext), size: file.size }]
  const { error } = await db.from('campaigns')
    .update({ attachments, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) {
    await db.storage.from('documents').remove([path])
    return NextResponse.json({ error: 'שמירת הקובץ נכשלה' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, attachments })
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('newsletter', 'edit')
  if (!ctx || ctx instanceof NextResponse) return forbidden()

  const { id } = await params
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const cur = await loadDraft(db, id)
  if (cur.error) return cur.error

  const path = request.nextUrl.searchParams.get('path') ?? ''
  const attachments = cur.atts!.filter(a => a.path !== path)
  if (attachments.length === cur.atts!.length) return NextResponse.json({ error: 'הקובץ לא נמצא' }, { status: 404 })

  const { error } = await db.from('campaigns')
    .update({ attachments, updated_at: new Date().toISOString() }).eq('id', id)
  if (error) return NextResponse.json({ error: 'המחיקה נכשלה' }, { status: 500 })

  // ⚠️ שכפול קמפיין מעתיק את הנתיבים ולא את הקבצים. מוחקים מהאחסון רק קובץ
  // שהועלה לקמפיין הזה, כדי לא לשבור את המקור או את העותק.
  if (path.startsWith(`${ATTACH_DIR}${id}/`)) {
    await db.storage.from('documents').remove([path]).catch(() => null)
  }
  return NextResponse.json({ ok: true, attachments })
}
