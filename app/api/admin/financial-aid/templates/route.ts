import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import {
  AID_APPROVAL_TEMPLATES_KEY, AID_TEMPLATES_KEY, AID_TEMPLATES_SEED_KEY, DEFAULT_AID_APPROVAL_TEMPLATES, LAST_YEAR_TEMPLATE,
  cleanAidTemplates, parseAidTemplates, withTemplate,
} from '@/lib/aidTemplates'

// תבניות ההודעה למבקש בהתכתבות של מחלקת סיוע — קריאה לכל מי שרואה את המחלקה, שמירה לעורכים.
// 🔴 21.12.2026: ?kind=approval — השטאנצים של חלונית "אישור הבקשה" (רשימה נפרדת).
export const dynamic = 'force-dynamic'

const isApproval = (request: NextRequest) => request.nextUrl.searchParams.get('kind') === 'approval'

export async function GET(request: NextRequest) {
  if (!(await requirePermission('financial_aid', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  if (isApproval(request)) {
    const { data } = await db.from('app_settings').select('value').eq('key', AID_APPROVAL_TEMPLATES_KEY).maybeSingle()
    const saved = (data as { value?: string | null } | null)?.value
    let templates = DEFAULT_AID_APPROVAL_TEMPLATES
    if (saved) { try { templates = cleanAidTemplates(JSON.parse(saved)) } catch { /* ברירת המחדל */ } }
    return NextResponse.json({ templates }, { headers: { 'Cache-Control': 'no-store' } })
  }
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
  if (isApproval(request)) {
    const { error } = await db.from('app_settings').upsert(
      { key: AID_APPROVAL_TEMPLATES_KEY, value: JSON.stringify(templates), updated_at: now }, { onConflict: 'key' })
    if (error) return NextResponse.json({ error: 'שמירת התבניות נכשלה' }, { status: 500 })
    return NextResponse.json({ ok: true, templates })
  }
  // הסימון: התבנית שנוספה (16.12) כבר "נראתה" — מחיקה שלה נשארת מחוקה
  const { error } = await db.from('app_settings').upsert([
    { key: AID_TEMPLATES_KEY, value: JSON.stringify(templates), updated_at: now },
    { key: AID_TEMPLATES_SEED_KEY, value: '1', updated_at: now },
  ], { onConflict: 'key' })
  if (error) return NextResponse.json({ error: 'שמירת התבניות נכשלה' }, { status: 500 })
  return NextResponse.json({ ok: true, templates })
}
