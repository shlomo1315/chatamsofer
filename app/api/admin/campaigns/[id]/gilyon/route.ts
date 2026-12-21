import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { sanitizeMailHtml } from '@/lib/gilyonotRichHtml'
import { gilyonContent, gilyonDesignOf } from '@/lib/newsletter/gilyonStyle'

// שמירה של קמפיין "בסגנון הגיליון" מעורך הגיליון (app/admin/gilyonot/MailEditor.tsx):
// PATCH { body_html?, design?, subject? }. קריאה ראשונה גם מעבירה את הקמפיין לסגנון הזה.
// הפרטים ב-lib/newsletter/gilyonStyle.ts.
export const dynamic = 'force-dynamic'

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('newsletter', 'edit')
  if (!ctx || ctx instanceof NextResponse) return forbidden()

  const { id } = await params
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const { data: cur } = await db.from('campaigns')
    .select('status, content, content_mode, raw_html').eq('id', id).maybeSingle()
  if (!cur) return NextResponse.json({ error: 'הקמפיין לא נמצא' }, { status: 404 })
  if (['sending', 'sent'].includes(String(cur.status))) {
    return NextResponse.json({ error: 'לא ניתן לערוך קמפיין שכבר נשלח' }, { status: 400 })
  }

  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })

  const wasGilyon = gilyonDesignOf(cur)
  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
    content_mode: 'html',
    content: gilyonContent(body.design !== undefined ? body.design : wasGilyon ?? {}),
  }
  if (typeof body.body_html === 'string') patch.raw_html = sanitizeMailHtml(body.body_html)
  // מעבר ראשון מהעורך הרגיל: ה-HTML הישן הוא מסמך מלא ולא גוף לעורך, ולכן מתחילים בגוף ריק
  else if (!wasGilyon) patch.raw_html = '<p><br></p>'
  if (typeof body.subject === 'string') patch.subject = body.subject.trim().slice(0, 200)

  const { error } = await db.from('campaigns').update(patch).eq('id', id)
  if (error) return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })
  return NextResponse.json({ ok: true, content: patch.content, raw_html: patch.raw_html ?? cur.raw_html })
}
