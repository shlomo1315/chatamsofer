import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { learnerEvents, recentEvents } from '@/lib/shas/events'
import { isUuid } from '@/lib/shas/admin'

// חלוקת הש"ס — יומן האירועים.
// GET ?learnerId=<uuid> → { events } — כל ההיסטוריה של נרשם (כרטיס הנרשם)
// GET ?days=<1–120>     → { events } — כל מה שקרה בתקופה (לשונית "פעילות" ומצב הערוצים). ברירת מחדל 30.
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  if (!(await requirePermission('shas', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const sp = request.nextUrl.searchParams
  const learnerId = sp.get('learnerId')
  try {
    if (learnerId !== null) {
      if (!isUuid(learnerId)) return NextResponse.json({ error: 'נרשם לא תקין' }, { status: 400 })
      return NextResponse.json({ events: await learnerEvents(db, learnerId) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const days = Math.min(120, Math.max(1, Math.floor(Number(sp.get('days') ?? 30)) || 30))
    const since = new Date(Date.now() - days * 86_400_000).toISOString()
    return NextResponse.json({ days, events: await recentEvents(db, since) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'טעינת היומן נכשלה' }, { status: 500 })
  }
}
