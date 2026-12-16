import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { scrambleBytes, DOC_CIPHER_ID } from '@/lib/docCipher'
import { isUuid } from '@/lib/shas/admin'

// חלוקת הש"ס — הקלטת השם / העיר של לומד שנרשם בטלפון. GET ?learnerId=<uuid>&kind=name|city
//
// 🔴 לא קישור חתום לאחסון: נטפרי חוסם תגובת audio/* (418) והנגן נשאר ריק.
//    כמו ביריד (book-fair/orders/[id]/recording): JSON עם base64 מעורבל, ו-AudioFromData מרכיב Blob בדפדפן.
// 🔴 המפתח נקרא מהמסד ולא מפרמטר, ורק מתחת ל-shas/ — אחרת אפשר היה לקרוא כל קובץ בדלי.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const notFound = () => NextResponse.json({ error: 'ההקלטה לא נמצאה' }, { status: 404 })

export async function GET(request: NextRequest) {
  if (!(await requirePermission('shas', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const learnerId = request.nextUrl.searchParams.get('learnerId')
  const kind = request.nextUrl.searchParams.get('kind')
  if (!isUuid(learnerId) || (kind !== 'name' && kind !== 'city')) {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }

  const col = kind === 'name' ? 'name_audio' : 'city_audio'
  const { data } = await db.from('shas_learners').select(col).eq('id', learnerId).maybeSingle()
  const key = String((data as Record<string, unknown> | null)?.[col] ?? '')
  if (!key.startsWith('shas/') || key.includes('..') || key.includes('\\')) return notFound()

  const { data: blob } = await db.storage.from('documents').download(key)
  if (!blob) return notFound()
  const buf = await blob.arrayBuffer()
  return NextResponse.json({
    contentType: key.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav',
    size: buf.byteLength,
    enc: DOC_CIPHER_ID,
    data: Buffer.from(scrambleBytes(new Uint8Array(buf))).toString('base64'),
  }, { headers: { 'Cache-Control': 'no-store' } })
}
