import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { attachmentDisposition } from '@/lib/gilyonotFileName'
import { BODY_FILES_DIR, BODY_FILE_ID_RE, bodyFileName } from '@/lib/gilyonotBodyFiles'

// הורדת קובץ שנוסף בגוף מייל הגיליון. ציבורי, כי הנמען פותח מהמייל; המזהה אקראי ולא ניתן לניחוש,
// והגישה מוגבלת לתיקייה הזו בלבד. ההקלקה נספרת בקישור המעקב (/api/gilyonot/c).
export const dynamic = 'force-dynamic'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const db = BODY_FILE_ID_RE.test(id) ? getServiceClient() : null
  const { data: file } = db ? await db.storage.from('documents').download(`${BODY_FILES_DIR}${id}`) : { data: null }
  if (!file) return new NextResponse('הקובץ לא נמצא', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  return new NextResponse(file.stream(), {
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'Content-Disposition': attachmentDisposition(bodyFileName(new URL(request.url).searchParams.get('n') ?? '', id)),
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex',
      'Cache-Control': 'private, no-store',
    },
  })
}
