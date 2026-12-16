import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { AID_TEMPLATES_KEY, AID_TEMPLATES_SEED_KEY, LAST_YEAR_TEMPLATE, cleanAidTemplates, parseAidTemplates, withTemplate } from '@/lib/aidTemplates'

// תבניות ההודעה למבקש בהתכתבות של מחלקת סיוע — קריאה לכל מי שרואה את המחלקה, שמירה לעורכים.
export const dynamic = 'force-dynamic'

export async function GET() {
  if (!(await requirePermission('financial_aid', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { data: rows } = await db.from('app_settings').select('key, value').in('key', [AID_TEMPLATES_KEY, AID_TEMPLATES_SEED_KEY])
  const saved = (rows ?? []).find(r => r.key === AID_TEMPLATES_KEY)?.value as string | null | undefined
  let templates = parseAidTemplates(saved)
  // 🔴 16.12: "הגשה בשנה האחרונה" נוספת פעם אחת גם לרשימה שכבר נשמרה. מחיקה אחר כך — נשארת מחוקה.
  if (saved && !(rows ?? []).some(r => r.key === AID_TEMPLATES_SEED_KEY)) {
    templates = withTemplate(templates, LAST_YEAR_TEMPLATE)
    const now = new Date().toISOString()
    await db.from('app_settings').upsert([
      { key: AID_TEMPLATES_KEY, value: JSON.stringify(templates), updated_at: now },
      { key: AID_TEMPLATES_SEED_KEY, value: '1', updated_at: now },
    ], { onConflict: 'key' })
  }
  return NextResponse.json({ templates }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request: NextRequest) {
  if (!(await requirePermission('financial_aid', 'edit'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const body = await request.json().catch(() => ({}))
  const templates = cleanAidTemplates((body as { templates?: unknown }).templates)
  // ⚠️ app_settings.value היא עמודת text — אובייקט גולמי נשמר בשקט כ-"[object Object]"
  const now = new Date().toISOString()
  // הסימון: התבנית שנוספה (16.12) כבר "נראתה" — מחיקה שלה נשארת מחוקה
  const { error } = await db.from('app_settings').upsert([
    { key: AID_TEMPLATES_KEY, value: JSON.stringify(templates), updated_at: now },
    { key: AID_TEMPLATES_SEED_KEY, value: '1', updated_at: now },
  ], { onConflict: 'key' })
  if (error) return NextResponse.json({ error: 'שמירת התבניות נכשלה' }, { status: 500 })
  return NextResponse.json({ ok: true, templates })
}
