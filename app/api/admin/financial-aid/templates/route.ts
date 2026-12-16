import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { AID_TEMPLATES_KEY, cleanAidTemplates, parseAidTemplates } from '@/lib/aidTemplates'

// תבניות ההודעה למבקש בהתכתבות של מחלקת סיוע — קריאה לכל מי שרואה את המחלקה, שמירה לעורכים.
export const dynamic = 'force-dynamic'

export async function GET() {
  if (!(await requirePermission('financial_aid', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { data } = await db.from('app_settings').select('value').eq('key', AID_TEMPLATES_KEY).maybeSingle()
  return NextResponse.json({ templates: parseAidTemplates(data?.value as string | null) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest) {
  if (!(await requirePermission('financial_aid', 'edit'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const body = await request.json().catch(() => ({}))
  const templates = cleanAidTemplates((body as { templates?: unknown }).templates)
  // ⚠️ app_settings.value היא עמודת text — אובייקט גולמי נשמר בשקט כ-"[object Object]"
  const { error } = await db.from('app_settings').upsert(
    { key: AID_TEMPLATES_KEY, value: JSON.stringify(templates), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return NextResponse.json({ error: 'שמירת התבניות נכשלה' }, { status: 500 })
  return NextResponse.json({ ok: true, templates })
}
