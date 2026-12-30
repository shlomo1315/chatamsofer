import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient, requirePermission } from '@/lib/apiAuth'
import { clampMonths, loadMonthlySummary } from '@/lib/maternityMonthly'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }

// פילוח חודשי וממוצעים (?months=4). מספרים בלבד, בלי פרטי משפחות.
export async function GET(request: NextRequest) {
  if (!(await requirePermission('maternity', 'view'))) return NextResponse.json({ error: 'לא מורשה' }, { status: 401, headers: NO_STORE })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500, headers: NO_STORE })
  try {
    const months = clampMonths(request.nextUrl.searchParams.get('months') ?? undefined)
    return NextResponse.json(await loadMonthlySummary(db, months), { headers: NO_STORE })
  } catch (e) {
    console.error('[reports/maternity-monthly]', e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'שליפת הנתונים נכשלה' }, { status: 500, headers: NO_STORE })
  }
}
