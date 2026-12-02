import { NextResponse, type NextRequest } from 'next/server'
import { requireAdmin, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { logActivity } from '@/lib/activityLog'
import { autoSendLineageFixLink } from '@/lib/lineageInquiry'
import { benName } from '@/lib/deepReviewRecheck'
import type { GapNode } from '@/lib/deepReviewGaps'
import { OPEN_STATUSES, SWEEP_REJECT_ACTION, planMinGenerationsSweep, type SweepBen } from '@/lib/minGenerationsSweep'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// כלל שבעת הדורות על כל התיקים הפתוחים. ראו lib/minGenerationsSweep.
//
// 🔴 בלי { apply: true } — תצוגה מקדימה בלבד, בלי שום שינוי במסד.
// ⚠️ העדכון מותנה בסטטוס שהיה בתצוגה, כדי לא לדרוס החלטה שהתקבלה בינתיים.
// sendLinks: true → כל משפחה שנדחתה מקבלת קישור לתיקון במייל, כמו ברישום
// (autoSendLineageFixLink: רק עם מייל תקין ושיוך לעץ, ולא אם כבר נשלח קישור בתוקף).
// ─────────────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  const staff = await requireAdmin()
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  let body: { apply?: boolean; sendLinks?: boolean } = {}
  try { body = await request.json() } catch { /* בלי גוף = תצוגה מקדימה */ }

  const [nodes, bens] = await Promise.all([
    fetchAllRows<GapNode>((f, t) => db.from('lineage_nodes').select('id, name, parent_id, generation').range(f, t)),
    fetchAllRows<SweepBen>((f, t) => db.from('beneficiaries')
      .select('id, id_number, full_name, family_name, eligibility_status, deep_review_reason, lineage_node_id, lineage_chain, lineage_manual')
      .in('eligibility_status', [...OPEN_STATUSES]).order('id').range(f, t)),
  ])
  const loadError = nodes.error || bens.error
  // 🔴 עץ חלקי = דורות שגויים = דחייה שגויה. כשל בטעינה עוצר הכול.
  if (loadError) return NextResponse.json({ error: `טעינה נכשלה: ${loadError}` }, { status: 500 })

  const plan = planMinGenerationsSweep(bens.rows, new Map(nodes.rows.map(n => [n.id, n])))
  const person = (e: { ben: SweepBen; generation: number | null }) =>
    ({ id: e.ben.id, name: benName(e.ben), generation: e.generation, status: e.ben.eligibility_status })
  const summary = {
    total: bens.rows.length,
    ok: plan.ok,
    reject: plan.reject.map(person),
    borderline: plan.borderline.map(person),
    unknown: plan.unknown.map(person),
  }

  if (body.apply !== true) return NextResponse.json({ dryRun: true, ...summary })

  const now = new Date().toISOString()
  let rejected = 0, linksSent = 0
  const failed: { name: string; error: string }[] = []
  for (const e of plan.reject) {
    const { data, error } = await db.from('beneficiaries')
      .update({ eligibility_status: 'rejected', deep_review_reason: e.reason, updated_at: now })
      .eq('id', e.ben.id).eq('eligibility_status', String(e.ben.eligibility_status))
      .select('id')
    if (error) { failed.push({ name: benName(e.ben), error: error.message }); continue }
    if (!data?.length) continue   // הסטטוס השתנה בינתיים
    rejected++
    await logActivity(db, {
      userId: staff.userId, action: SWEEP_REJECT_ACTION, entityType: 'beneficiary', entityId: e.ben.id,
      details: { prevStatus: e.ben.eligibility_status, prevReason: e.ben.deep_review_reason ?? null, generation: e.generation },
    })
    if (body.sendLinks === true && await autoSendLineageFixLink(db, e.ben.id, staff.userId)) linksSent++
  }
  return NextResponse.json({ dryRun: false, ...summary, rejected, linksSent, failed })
}
