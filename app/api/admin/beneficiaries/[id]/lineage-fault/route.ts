import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { loadLineageFault } from '@/lib/lineageFaultLoad'

export const dynamic = 'force-dynamic'

// "מה התקלה" למשפחה אחת — ראו lib/lineageFaultExplain.ts ו-lib/lineageFaultLoad.ts.
// ⚠️ קריאה בלבד: לא משנה סטטוס ולא שולח מיילים.

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requirePermission('lineage', 'edit'))) return forbidden()
  const { id } = await params
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const r = await loadLineageFault(db, id)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  return NextResponse.json({ family: r.family, ...r.explanation }, { headers: { 'Cache-Control': 'no-store' } })
}
