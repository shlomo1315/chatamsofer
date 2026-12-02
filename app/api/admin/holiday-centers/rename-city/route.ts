import { NextResponse, type NextRequest } from 'next/server'
import { unauthorized, getServiceClient, requirePermission } from '@/lib/apiAuth'
import { planRenameCity, type CityCenter } from '@/lib/holidayCenterCities'

export const dynamic = 'force-dynamic'

// שינוי שם של עיר שלמה (או מיזוג לעיר קיימת) בבת אחת.
//
// 🔴 בטוח לנתונים קיימים: משפחות, שוברים ופתיחות מצביעים על המוקד לפי id ולא
// לפי שם העיר, ולכן רק שדה העיר בשורות המוקד משתנה. מה שכן משתנה הוא תפריט
// הערים בטלפון — הקלטה קיימת של רשימת הערים תתריע שהיא התיישנה.
export async function POST(request: NextRequest) {
  const staff = await requirePermission('distributions', 'edit')
  if (!staff) return unauthorized()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const b = await request.json().catch(() => ({})) as { from?: string; to?: string }
  const { data, error } = await db.from('holiday_centers').select('id, city, name, region, is_active')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const plan = planRenameCity((data ?? []) as CityCenter[], String(b.from ?? ''), String(b.to ?? ''))
  if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: 400 })

  const { error: upErr } = await db.from('holiday_centers').update({ city: plan.to }).in('id', plan.ids)
  if (upErr) {
    const msg = upErr.code === '23505' ? 'כבר קיים מוקד בשם זה באותה עיר' : upErr.message
    return NextResponse.json({ error: msg }, { status: 400 })
  }
  return NextResponse.json({ ok: true, updated: plan.ids.length, to: plan.to, merged: plan.merged })
}
