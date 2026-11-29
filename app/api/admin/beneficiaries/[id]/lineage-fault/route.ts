import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { buildApprovedRefTree } from '@/lib/lineageApprovedRef'
import { explainLineageFault } from '@/lib/lineageFaultExplain'
import type { GapBen, GapNode } from '@/lib/deepReviewGaps'

export const dynamic = 'force-dynamic'

// "מה התקלה" למשפחה אחת — ראו lib/lineageFaultExplain.ts.
// ⚠️ קריאה בלבד: לא משנה סטטוס ולא שולח מיילים.
// ⚠️ הקובץ המאושר נטען ישירות: כשל בטעינה מחזיר שגיאה ולא "תקין" שקרי.
// 🔴 service client: ב-lineage_approved_ref ו-lineage_nodes יש RLS.

type RefRow = { key: string; name: string; generation: number; parent_key: string | null }
const MAX_DEPTH = 40

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!(await requirePermission('lineage', 'edit'))) return forbidden()
  const { id } = await params
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const [benRes, ref, sugRes, invRes] = await Promise.all([
    db.from('beneficiaries')
      .select('id, id_number, full_name, spouse_name, family_name, eligibility_status, deep_review_reason, lineage_node_id, lineage_chain, lineage_manual')
      .eq('id', id).maybeSingle(),
    fetchAllRows<RefRow>((f, t) => db.from('lineage_approved_ref').select('key, name, generation, parent_key').range(f, t)),
    db.from('lineage_review_suggestions')
      .select('created_at, status, payload')
      .eq('beneficiary_id', id).eq('kind', 'note')
      .order('created_at', { ascending: false }).limit(10),
    db.from('lineage_share_invites')
      .select('created_at, last_used_at, expires_at, revoked_at')
      .eq('beneficiary_id', id).eq('mode', 'order')
      .order('created_at', { ascending: false }).limit(1),
  ])
  if (benRes.error || ref.error) return NextResponse.json({ error: 'טעינה נכשלה' }, { status: 500 })
  const ben = benRes.data as (GapBen & { deep_review_reason: string | null }) | null
  if (!ben) return NextResponse.json({ error: 'התיק לא נמצא' }, { status: 404 })
  if (!ref.rows.length) return NextResponse.json({ error: 'הקובץ המאושר ריק — אין מול מה לבדוק' }, { status: 500 })

  // רק המסלול של המשפחה, מהעוגן עד השורש — לא כל העץ
  const byId = new Map<string, GapNode>()
  let cur = ben.lineage_node_id
  for (let i = 0; cur && i < MAX_DEPTH && !byId.has(cur); i++) {
    const { data, error } = await db.from('lineage_nodes').select('id, name, parent_id, generation, status').eq('id', cur).maybeSingle()
    if (error) return NextResponse.json({ error: 'טעינת העץ נכשלה' }, { status: 500 })
    if (!data) break
    byId.set(data.id, data as GapNode)
    cur = (data as GapNode).parent_id
  }

  // רק תשובות מקישור התיקון, לא הערות צוות
  const suggestions = ((sugRes.data ?? []) as { created_at: string; status: string | null; payload: { source?: string } | null }[])
    .filter(s => s.payload?.source === 'lineage_link_editor')

  const explanation = explainLineageFault({
    ben, byId, refRows: ref.rows, approved: buildApprovedRefTree(ref.rows),
    suggestions, invite: (invRes.data ?? [])[0] ?? null,
  })
  return NextResponse.json({
    family: { id_number: ben.id_number, name: ben.family_name || ben.full_name, status: ben.eligibility_status, deep_review_reason: ben.deep_review_reason },
    ...explanation,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
