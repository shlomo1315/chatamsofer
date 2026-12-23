import { NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { fitsInMail, loadIssue } from '@/lib/gilyonotSender'
import { BODY_FILES_DIR, BODY_FILE_MAX_MB, detectBodyFileType } from '@/lib/gilyonotBodyFiles'

// העלאת PDF או Word שנוסף כאלמנט בגוף המייל. הצירוף עצמו נקבע לפי גוף המייל: lib/gilyonotBodyFiles.ts
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requirePermission('gilyonot', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const issue = await loadIssue(db, (await params).id)
  if (!issue) return NextResponse.json({ error: 'הגיליון לא נמצא' }, { status: 404 })
  if (issue.status === 'sending' || issue.status === 'paused') return NextResponse.json({ error: 'הגיליון נשלח כרגע, ואי אפשר להוסיף קובץ' }, { status: 409 })

  const form = await request.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File) || !file.size) return NextResponse.json({ error: 'בחרו קובץ' }, { status: 400 })
  if (file.size > BODY_FILE_MAX_MB * 1024 * 1024) return NextResponse.json({ error: `הקובץ גדול מדי (עד ${BODY_FILE_MAX_MB}MB)` }, { status: 400 })
  const sizes = issue as { file_size?: number | null; file2_size?: number | null }
  if (!fitsInMail((sizes.file_size ?? 0) + (sizes.file2_size ?? 0) + file.size)) {
    return NextResponse.json({ error: 'הקובץ יחד עם הגיליון גדולים מדי למייל אחד (המגבלה כ-30MB). כווצו אותו או העלו קטן יותר.' }, { status: 400 })
  }

  const content = Buffer.from(await file.arrayBuffer())
  const type = detectBodyFileType(file.name, content.subarray(0, 1024))
  if (!type) return NextResponse.json({ error: 'אפשר לצרף רק קובץ PDF או Word תקין' }, { status: 400 })

  const id = `${randomUUID()}.${type.ext}`
  const { error } = await db.storage.from('documents').upload(`${BODY_FILES_DIR}${id}`, content, { contentType: type.mime, upsert: false })
  if (error) {
    console.error('[gilyonot/attach] העלאה נכשלה:', error.message)
    return NextResponse.json({ error: 'העלאת הקובץ נכשלה' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, id })
}
