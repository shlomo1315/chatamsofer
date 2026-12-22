import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { mailFor, type DepartmentKey } from '@/lib/departments'
import { buildGilyonCampaignHtml, gilyonDesignOf } from '@/lib/newsletter/gilyonStyle'

// תצוגה חיה מעורך הגיליון בתוך הניוזלטר, לפני שמירה: אותו בנאי כמו במייל שנשלח.
export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePermission('newsletter', 'view')
  if (!ctx || ctx instanceof NextResponse) return forbidden()

  const { id } = await params
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const { data: c } = await db.from('campaigns')
    .select('content, content_mode, raw_html, preheader, from_department').eq('id', id).maybeSingle()
  if (!c) return NextResponse.json({ error: 'הקמפיין לא נמצא' }, { status: 404 })

  const body = await request.json().catch(() => ({})) as Record<string, unknown>
  const dept = mailFor((c.from_department as DepartmentKey) ?? 'mailing')
  const html = buildGilyonCampaignHtml({
    bodyHtml: typeof body.body_html === 'string' ? body.body_html : c.raw_html,
    design: body.design !== undefined ? body.design : gilyonDesignOf(c),
    preheader: c.preheader,
    // קישור הסרה לדוגמה: מוצג כמו אצל הנמען, ולא מסיר אף אחד
    unsubscribeUrl: '#',
    fromEmail: dept.fromEmail,
    fromName: dept.fromName,
  })
  return new NextResponse(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'SAMEORIGIN' },
  })
}
