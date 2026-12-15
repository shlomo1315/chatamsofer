// ─────────────────────────────────────────────────────────────────────────────
// 🔴 (15.12, שלמה: "תמזג גם את שני הכפולים בדור 6") — מיזוג שני צמתים כפולים,
// *בדיוק* כמו מסך המיזוג (app/api/admin/lineage/merge): צילום הקובץ המאושר,
// mergeWithCascade (מפל למטה ולמעלה, בלי התאמה מקורבת), ניקוי מטמון, יומן,
// ו-afterLineageChange (הקובץ עוקב, שרשראות הכרטסות, שחרור וסיבות).
//
// POST עם Authorization: Bearer <CRON_SECRET>, ?keep=<id>&merge=<id>.
// ברירת המחדל: בדיקה יבשה (תוכנית המפל בשמות). ?apply=1 — מבצע.
// ─────────────────────────────────────────────────────────────────────────────
import { randomUUID } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { loadCascadePlan, mergeWithCascade } from '@/lib/lineageMerge'
import { afterLineageChange, snapshotRef } from '@/lib/lineageAfterChange'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { logActivity } from '@/lib/activityLog'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const sp = new URL(request.url).searchParams
  const apply = sp.get('apply') === '1'
  const keepId = String(sp.get('keep') ?? '')
  const mergeId = String(sp.get('merge') ?? '')
  if (!keepId || !mergeId || keepId === mergeId) return NextResponse.json({ error: 'keep/merge' }, { status: 400 })

  const { plan, nodes } = await loadCascadePlan(db, keepId, [mergeId], { up: true, down: true, upApprox: false })
  const byId = new Map(nodes.map(n => [n.id, n]))
  const keep = byId.get(keepId)
  const other = byId.get(mergeId)
  if (!keep || !other) return NextResponse.json({ error: 'צומת לא נמצא' }, { status: 404 })
  if (keep.parent_id !== other.parent_id) return NextResponse.json({ error: 'לא תחת אותו אב' }, { status: 400 })
  const steps = plan.steps.map(s => ({
    generation: s.generation, direction: s.direction,
    keep: byId.get(s.keepId)?.name, merge: s.mergeIds.map(id => byId.get(id)?.name),
  }))
  if (!apply) return NextResponse.json({ apply, steps, stopped: plan.stopped, totalMerged: plan.totalMerged })

  const snapshot = await snapshotRef(db)
  const batchId = randomUUID()
  // הניסוח המלא (עם שם האישה) נשאר — זה של הצומת שנשאר
  const result = await mergeWithCascade(db, {
    keepId, mergeIds: [mergeId], batchId, names: { [keepId]: keep.name },
    cascadeDown: true, cascadeUp: true, cascadeUpApprox: false,
  })
  invalidateLineageCache()
  await logActivity(db, {
    action: 'lineage_nodes_merged', entityType: 'lineage_node', entityId: keepId,
    details: { batchId, requested: 1, cascaded: result.cascadedCount, children: result.reassignedChildren, beneficiaries: result.reassignedBeneficiaries, source: 'cron/lineage-merge-pair' },
  }).catch(() => {})
  const after = await afterLineageChange(db, { source: 'lineage_merge', snapshot, batchId })
  return NextResponse.json({ apply, steps, ...result, batchId, released: after.released })
}
