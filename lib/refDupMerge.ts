// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (Shlomo): "Merge the duplicates" — nodes in gens 2–5 that match the
// approved file but are still pending, because the same person already sits in
// the tree as approved (e.g. "Rabbi Yaakov Yehoshua Pines" ×4).
//
// The plan comes from planRefAlignment (12.10, conservative rules: matching against
// the approved file, a conflicting wife = not merged). Only a part of it is executed:
//   • only 'merge' operations, where the survivor is marked approved and is already in
//     its place (no move or creation is needed first);
//   • only pending nodes are absorbed — rejected ones are not touched;
//   • names are not changed (the survivor keeps its name).
// The execution is the regular merge (mergeWithCascade, cascading down): children and
// registrants move to the survivor. One batchId for everything ⇒ a single undo
// (/api/admin/lineage/merge/undo) restores it all.
// ─────────────────────────────────────────────────────────────────────────────

import { randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { planRefAlignment, type AlignNode, type AlignRef } from './lineageRefAlign'
import { mergeWithCascade, recalcGenerations } from './lineageMerge'
import { afterLineageChange, snapshotRef } from './lineageAfterChange'
import { invalidateLineageCache } from './lineageSync'
import { logActivity } from './activityLog'
import { EARLY_DEPTH } from './lineageDeviation'

type Node = AlignNode & { generation: number }
export interface RefDupMerge { keepId: string; keepName: string; generation: number; merge: { id: string; name: string }[] }

export function planRefDupMerges(nodes: Node[], ref: AlignRef[]): { merges: RefDupMerge[]; skipped: { keep: string; reason: string }[] } {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const plan = planRefAlignment(nodes, ref)
  const moved = new Set(plan.ops.filter(o => o.op === 'move').map(o => (o as { id: string }).id))
  const merges: RefDupMerge[] = []
  const skipped: { keep: string; reason: string }[] = []
  for (const op of plan.ops) {
    if (op.op !== 'merge') continue
    const keep = byId.get(op.keep)
    if (!keep) { skipped.push({ keep: op.keep, reason: 'השורד אינו צומת קיים' }); continue }
    if (keep.status !== 'verified') { skipped.push({ keep: keep.name, reason: 'השורד אינו מאושר' }); continue }
    if (moved.has(keep.id)) { skipped.push({ keep: keep.name, reason: 'השורד צריך הזזה' }); continue }
    const ids = op.ids.map(id => byId.get(id)).filter((n): n is Node =>
      !!n && n.status === 'pending' && n.generation >= 2 && n.generation <= EARLY_DEPTH)
    if (!ids.length) continue
    merges.push({ keepId: keep.id, keepName: keep.name, generation: keep.generation, merge: ids.map(n => ({ id: n.id, name: n.name })) })
  }
  return { merges, skipped }
}

export async function runRefDupMerge(db: SupabaseClient, opts: { apply: boolean; userId?: string | null }) {
  const [nodes, ref] = await Promise.all([
    fetchAllRows<Node>((f, t) => db.from('lineage_nodes').select('id, name, parent_id, generation, status').order('id').range(f, t)),
    db.from('lineage_approved_ref').select('key, name, generation, parent_key'),
  ])
  if (nodes.error) throw new Error(nodes.error)
  if (ref.error || !Array.isArray(ref.data) || ref.data.length < 100) throw new Error('הקובץ המאושר לא נטען — עוצרים')
  const { merges, skipped } = planRefDupMerges(nodes.rows, ref.data as AlignRef[])

  // The pending nodes in the file that are not covered by any merge — for the report only.
  const covered = new Set(merges.flatMap(m => m.merge.map(x => x.id)))
  const res = {
    apply: opts.apply,
    merges: merges.map(m => ({ keep: `${m.keepName} (דור ${m.generation})`, keepId: m.keepId, absorb: m.merge.map(x => x.name) })),
    absorbedTotal: covered.size,
    skipped,
    batchId: null as string | null,
    applied: null as null | { merged: number; cascaded: number; children: number; beneficiaries: number; failed: { keep: string; error: string }[] },
  }
  if (!opts.apply || !merges.length) return res

  const snapshot = await snapshotRef(db)
  const batchId = randomUUID()
  res.batchId = batchId
  let merged = 0, cascaded = 0, children = 0, beneficiaries = 0
  const failed: { keep: string; error: string }[] = []
  for (const m of merges) {
    try {
      const r = await mergeWithCascade(db, {
        keepId: m.keepId, mergeIds: m.merge.map(x => x.id), batchId, userId: opts.userId ?? null,
        cascadeDown: true, cascadeUp: false, skipRecalc: true,
      })
      merged += r.mergedCount - r.cascadedCount; cascaded += r.cascadedCount
      children += r.reassignedChildren; beneficiaries += r.reassignedBeneficiaries
    } catch (e) {
      failed.push({ keep: m.keepName, error: e instanceof Error ? e.message : String(e) })
    }
  }
  const root = nodes.rows.find(n => !n.parent_id)
  if (root) await recalcGenerations(db, root.id)
  invalidateLineageCache()
  await logActivity(db, {
    userId: opts.userId ?? null, action: 'lineage_nodes_merged', entityType: 'lineage_node', entityId: merges[0].keepId,
    details: { batchId, source: 'ref_dup_merge', requested: merged, cascaded, children, beneficiaries },
  }).catch(() => {})
  await afterLineageChange(db, { userId: opts.userId ?? null, source: 'lineage_merge', snapshot, batchId })
  res.applied = { merged, cascaded, children, beneficiaries, failed }
  console.log(`[ref-dup-merge] ${merged} מוזגו (+${cascaded} במפל), ${failed.length} נכשלו, batch ${batchId}`)
  return res
}
