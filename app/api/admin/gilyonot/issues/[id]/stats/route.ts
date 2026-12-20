import { NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { loadIssue } from '@/lib/gilyonotSender'
import { buildIssueStats, summarizeEvents, type DeliveryStatRow, type EventBreakdownRow } from '@/lib/gilyonotStats'

// פילוח השליחה של גיליון, לגרף שמתעדכן במסך: נשלחו, נמסרו, חזרו, פתחו והורידו.
export const dynamic = 'force-dynamic'

const PAGE = 1000
type Ctx = { params: Promise<{ id: string }> }

export async function GET(_r: Request, { params }: Ctx) {
  const staff = await requirePermission('gilyonot', 'view')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const issue = await loadIssue(db, (await params).id)
  if (!issue) return NextResponse.json({ error: 'הגיליון לא נמצא' }, { status: 404 })

  const rows: DeliveryStatRow[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db.from('gilyonot_deliveries')
      .select('status, sent_at, delivered_at, opened_at, downloaded_at, bounced_at, complained_at, clicked_at, unsubscribed_at, open_count')
      .eq('issue_id', issue.id).order('id').range(offset, offset + PAGE - 1)
    if (error) return NextResponse.json({ error: 'טעינת הנתונים נכשלה' }, { status: 500 })
    rows.push(...(data as DeliveryStatRow[]))
    if (data.length < PAGE) break
  }
  // פילוח לפי תוכנת מייל, ומה שסונן כמכונה (אפל, סורקים). קיים רק לגיליונות שנשלחו אחרי 20.12; ריק לפני
  const { data: breakdown, error: bErr } = await db.rpc('gilyonot_event_breakdown', { p_issue: issue.id })
  if (bErr) console.error('[gilyonot] פילוח האירועים נכשל:', bErr.message)
  return NextResponse.json({ status: issue.status, ...buildIssueStats(rows), events: summarizeEvents((breakdown ?? []) as EventBreakdownRow[]) }, { headers: { 'Cache-Control': 'no-store' } })
}
