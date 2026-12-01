import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, getServiceClient, forbidden } from '@/lib/apiAuth'
import { REG_COLS, TERMS_SETTING_KEY, termsSettingSchema } from '@/lib/matchmaker/conference'

export const dynamic = 'force-dynamic'

// הנרשמים לכנס (טלפון) והקלטת התקנון. צפייה: כל מי שיש לו גישה למחלקת השדכנים.
export async function GET() {
  if (!(await requirePermission('matchmaker_grants', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const [s, r] = await Promise.all([
    db.from('app_settings').select('value').eq('key', TERMS_SETTING_KEY).maybeSingle(),
    db.from('matchmaker_conference_registrations').select(REG_COLS).order('created_at', { ascending: false }).limit(5000),
  ])
  if (s.error || r.error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  return NextResponse.json({ terms: s.data?.value ?? '', registrations: r.data ?? [] }, { headers: { 'Cache-Control': 'no-store' } })
}

// החלפת הקלטת התקנון (שם קובץ בטכנוליין או כתובת https). עריכה בלבד.
export async function PUT(request: NextRequest) {
  if (!(await requirePermission('matchmaker_grants', 'edit'))) return forbidden()
  const parsed = termsSettingSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'קלט לא תקין' }, { status: 400 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { error } = await db.from('app_settings').upsert({ key: TERMS_SETTING_KEY, value: parsed.data.value, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  return NextResponse.json({ terms: parsed.data.value })
}
