import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/apiAuth'
import { latestDistribution, openCenters } from '@/lib/telephony/main/holidaysData'
import { citiesByNumber } from '@/lib/holidayCityMenu'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }

// GET: רשימת הערים והמוקדים כפי שהמתקשר שומע אותה עכשיו בבחירת מוקד (קריאה בלבד).
// אותו מקור בדיוק כמו השלוחה: המוקדים הפתוחים בחלוקה האחרונה, והמספור של citiesByNumber.
export async function GET() {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403, headers: NO_STORE })
  const dist = await latestDistribution<{ id: string; name?: string }>('id, name')
  if (!dist) return NextResponse.json({ distribution: null, cities: [] }, { headers: NO_STORE })
  const { centers } = await openCenters(dist.id)
  const cities = citiesByNumber(centers).map(c => ({
    number: c.number,
    city: c.city,
    centers: c.centers.map(x => ({ id: x.id, name: x.name })),
  }))
  return NextResponse.json({ distribution: dist.name ?? null, cities }, { headers: NO_STORE })
}
