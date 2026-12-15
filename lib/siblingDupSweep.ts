// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (שלמה): סריקת כפילויות בכל העץ, דור אחר דור.
//   • שם זהה בדיוק (אחרי השמטת תארים וגרשיים בלבד) → מיזוג אוטומטי.
//   • כל השאר → רשימה להכרעת שלמה. לא נוגעים.
//
// הקבוצות הן אותן "הצעות מיזוג" שמסך העץ מציג (clusterSimilarKids + הכלל המחמיר
// של lineageDupGroups), כך שהרשימה תואמת למה שרואים ב"כפילויות".
//
// מיזוג אוטומטי רק כשכל אלה מתקיימים:
//   • אותו הורה, אותו lineageIdentityKey, ואף צומת שנדחה בתת-הקבוצה;
//   • אין סתירת בן/חתן;
//   • לא הוכרע "לא אותו אדם" על אף זוג;
//   • לכל היותר צומת מאושר אחד בדורות 1–5 (שניים = שתי רשומות בקובץ המאושר → לשלמה).
// השורד: מאושר → עם הכי הרבה משפחות → עם הכי הרבה ילדים. שמו: שם השורד המאושר
// בדורות 1–5 (מהקובץ); אחרת הנוסח הארוך (עם התארים).
// הביצוע: mergeWithCascade (מפל כלפי מטה, statusRule any-verified), batchId אחד
// לכל הסבב ⇒ ביטול אחד דרך /api/admin/lineage/merge/undo. מלמעלה למטה, בכמה
// סבבים — מיזוג הורים הופך את ילדיהם לאחים.
// ─────────────────────────────────────────────────────────────────────────────

import { randomUUID } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { findSiblingDuplicates, pairKey } from './lineageDupGroups'
import { clusterSimilarKids, describeCluster } from './lineageKidClusters'
import { lineageIdentityKey } from './lineageNameFormat'
import { mergeWithCascade, recalcGenerations } from './lineageMerge'
import { afterLineageChange, snapshotRef } from './lineageAfterChange'
import { invalidateLineageCache } from './lineageSync'
import { logActivity } from './activityLog'
import { EARLY_DEPTH } from './lineageDeviation'

export interface SweepNode { id: string; name: string; parent_id: string | null; generation: number; status: string | null; relation: string | null }

export interface AutoMerge { keepId: string; keepName: string; name: string; generation: number; parentName: string; mergeIds: string[]; mergeNames: string[] }

export type ReviewWhy = 'different' | 'relation' | 'rejected' | 'two-ref' | 'not-dup-partial'

export interface ReviewMember { id: string; name: string; status: string | null; relation: string | null; kids: number; families: number }
export interface ReviewGroup {
  key: string
  generation: number
  parentId: string
  parentName: string
  path: string
  high: boolean
  reason: string
  why: ReviewWhy[]
  members: ReviewMember[]
}

const isLaw = (r: string | null | undefined) => r === 'son_in_law' || r === 'חתן'

const HONORIFIC = /שליט["״]?א|שיחי(ו|')|נ["״]י|הי["״]ו/
/**
 * הנוסח שנשאר אחרי מיזוג של שמות זהים: "רבי X ומרת Y משפחה".
 * בלי תוספות כבוד (שליט"א, שיחיו), ובלי ו' תועה בשם הבעל ("ראובן ויצחק ומרת…").
 * בשוויון — שם השורד, ואחריו הארוך.
 */
export function bestName(names: string[], keepName: string): string {
  const score = (raw: string) => {
    const s = raw.trim()
    const at = s.indexOf(' ומרת ')
    const husband = at > 0 ? s.slice(0, at).split(' ').slice(1) : []
    return (/^(רבי|מרת) /.test(s) ? 2 : 0) + (at > 0 ? 1 : 0)
      - (HONORIFIC.test(s) ? 4 : 0)
      - (husband.some(w => w.length > 2 && w.startsWith('ו')) ? 3 : 0)
  }
  return names.map(n => n.trim()).filter(Boolean)
    .sort((a, b) => score(b) - score(a) || Number(b === keepName.trim()) - Number(a === keepName.trim()) || b.length - a.length || a.localeCompare(b, 'he'))[0] ?? keepName
}

export function planSiblingSweep(
  nodes: SweepNode[],
  notDup: Set<string>,
  fam: Map<string, number>,
): { merges: AutoMerge[]; review: ReviewGroup[] } {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const kidsOf = new Map<string, SweepNode[]>()
  for (const n of nodes) if (n.parent_id) { const a = kidsOf.get(n.parent_id); if (a) a.push(n); else kidsOf.set(n.parent_id, [n]) }
  const kidsN = (id: string) => (kidsOf.get(id) ?? []).filter(k => k.status !== 'rejected').length
  const path = (id: string) => {
    const out: string[] = []
    let c = byId.get(id); let hops = 0
    while (c && hops++ < 60) { out.unshift(c.name); c = c.parent_id ? byId.get(c.parent_id) : undefined }
    return out.slice(1).join(' ← ')
  }

  const strict = new Map<string, string[][]>()
  for (const g of findSiblingDuplicates(nodes, notDup)) if (g.parentId) strict.set(g.parentId, [...(strict.get(g.parentId) ?? []), g.nodeIds])

  const merges: AutoMerge[] = []
  const review: ReviewGroup[] = []
  for (const [pid, kids] of kidsOf) {
    if (kids.length < 2) continue
    const par = byId.get(pid)!
    for (const cl of clusterSimilarKids(kids, par.name, notDup, strict.get(pid) ?? [])) {
      const members = cl.ids.map(id => byId.get(id)!).filter(Boolean)
      // תת-קבוצות של שם זהה בדיוק
      const byKey = new Map<string, SweepNode[]>()
      for (const m of members) {
        const k = lineageIdentityKey(m.name)
        if (!k) continue
        const a = byKey.get(k); if (a) a.push(m); else byKey.set(k, [m])
      }
      const why = new Set<ReviewWhy>()
      const absorbed = new Set<string>()
      for (const same of byKey.values()) {
        if (same.length < 2) continue
        const live = same.filter(m => m.status !== 'rejected')
        if (live.length < same.length) why.add('rejected')
        if (live.length < 2) continue
        if (new Set(live.map(m => isLaw(m.relation))).size > 1) { why.add('relation'); continue }
        let decided = false
        for (let i = 0; i < live.length && !decided; i++)
          for (let j = i + 1; j < live.length; j++) if (notDup.has(pairKey(live[i].id, live[j].id))) { decided = true; break }
        if (decided) { why.add('not-dup-partial'); continue }
        if (live.filter(m => m.status === 'verified' && m.generation <= EARLY_DEPTH).length > 1) { why.add('two-ref'); continue }
        const sorted = live.slice().sort((a, b) =>
          Number(b.status === 'verified') - Number(a.status === 'verified')
          || (fam.get(b.id) ?? 0) - (fam.get(a.id) ?? 0)
          || kidsN(b.id) - kidsN(a.id)
          || a.id.localeCompare(b.id))
        const keep = sorted[0]
        const name = keep.status === 'verified' && keep.generation <= EARLY_DEPTH
          ? keep.name
          : bestName(live.map(m => m.name), keep.name)
        const rest = sorted.slice(1)
        merges.push({
          keepId: keep.id, keepName: keep.name, name, generation: keep.generation, parentName: par.name,
          mergeIds: rest.map(m => m.id), mergeNames: rest.map(m => m.name),
        })
        for (const m of rest) absorbed.add(m.id)
      }
      // מה שנשאר בקבוצה אחרי המיזוג האוטומטי: אם עדיין יש 2+ — לשלמה.
      const left = members.filter(m => !absorbed.has(m.id))
      if (left.length < 2) continue
      if (new Set(left.map(m => lineageIdentityKey(m.name))).size > 1) why.add('different')
      if (!why.size) why.add('different')
      const d = describeCluster(left.map(m => m.name), par.name)
      review.push({
        key: left.map(m => m.id).sort().join(','),
        generation: par.generation + 1,
        parentId: pid,
        parentName: par.name,
        path: path(pid),
        high: d.high,
        reason: d.reason,
        why: [...why],
        members: left.map(m => ({ id: m.id, name: m.name, status: m.status, relation: m.relation, kids: kidsN(m.id), families: fam.get(m.id) ?? 0 })),
      })
    }
  }
  merges.sort((a, b) => a.generation - b.generation)
  review.sort((a, b) => a.generation - b.generation || a.path.localeCompare(b.path, 'he'))
  return { merges, review }
}

async function loadAll(db: SupabaseClient) {
  const [nodes, nd, bens] = await Promise.all([
    fetchAllRows<SweepNode>((f, t) => db.from('lineage_nodes').select('id, name, parent_id, generation, status, relation').order('id').range(f, t)),
    fetchAllRows<{ node_a: string; node_b: string }>((f, t) => db.from('lineage_not_duplicates').select('node_a, node_b').range(f, t)),
    fetchAllRows<{ lineage_node_id: string }>((f, t) =>
      db.from('beneficiaries').select('lineage_node_id').not('lineage_node_id', 'is', null).order('id').range(f, t)),
  ])
  if (nodes.error) throw new Error(nodes.error)
  if (nd.error) throw new Error(nd.error)
  if (bens.error) throw new Error(bens.error)
  const notDup = new Set(nd.rows.map(p => pairKey(p.node_a, p.node_b)))
  const fam = new Map<string, number>()
  for (const b of bens.rows) fam.set(b.lineage_node_id, (fam.get(b.lineage_node_id) ?? 0) + 1)
  return { nodes: nodes.rows, notDup, fam }
}

export async function runSiblingSweep(db: SupabaseClient, opts: { apply: boolean; userId?: string | null; maxPasses?: number }) {
  let data = await loadAll(db)
  let plan = planSiblingSweep(data.nodes, data.notDup, data.fam)
  const res = {
    apply: opts.apply,
    batchId: null as string | null,
    planned: plan.merges.map(m => ({ gen: m.generation, parent: m.parentName, keep: m.keepName, name: m.name, absorb: m.mergeNames })),
    passes: [] as { merged: number; cascaded: number; children: number; beneficiaries: number; failed: { keep: string; error: string }[] }[],
    review: plan.review,
  }
  if (!opts.apply || !plan.merges.length) return res

  const snapshot = await snapshotRef(db)
  const batchId = randomUUID()
  res.batchId = batchId
  const root = data.nodes.find(n => !n.parent_id)
  for (let pass = 0; pass < (opts.maxPasses ?? 15) && plan.merges.length; pass++) {
    let merged = 0, cascaded = 0, children = 0, beneficiaries = 0
    const failed: { keep: string; error: string }[] = []
    const gone = new Set<string>()
    for (const m of plan.merges) {
      // צומת שכבר נבלע במפל של מיזוג קודם באותו סבב — מדלגים; הסבב הבא יחשב מחדש.
      if (gone.has(m.keepId) || m.mergeIds.some(id => gone.has(id))) continue
      try {
        invalidateLineageCache()
        const r = await mergeWithCascade(db, {
          keepId: m.keepId, mergeIds: m.mergeIds, batchId, userId: opts.userId ?? null,
          names: m.name !== m.keepName ? { [m.keepId]: m.name } : undefined,
          cascadeDown: true, cascadeUp: false, skipRecalc: true, statusRule: 'any-verified',
        })
        merged += r.mergedCount - r.cascadedCount; cascaded += r.cascadedCount
        children += r.reassignedChildren; beneficiaries += r.reassignedBeneficiaries
        for (const id of m.mergeIds) gone.add(id)
        // המפל בולע גם ילדים — כדי לא להתנגש בהם, כל הסבב נחשב מחדש בסבב הבא.
        if (r.cascadedCount > 0) for (const x of plan.merges) if (x !== m && x.generation > m.generation) gone.add(x.keepId)
      } catch (e) {
        failed.push({ keep: m.keepName, error: e instanceof Error ? e.message : String(e) })
      }
    }
    res.passes.push({ merged, cascaded, children, beneficiaries, failed })
    if (root) await recalcGenerations(db, root.id)
    invalidateLineageCache()
    data = await loadAll(db)
    plan = planSiblingSweep(data.nodes, data.notDup, data.fam)
    if (!merged && !cascaded) break
  }
  res.review = plan.review
  const tot = res.passes.reduce((a, p) => ({ merged: a.merged + p.merged, cascaded: a.cascaded + p.cascaded }), { merged: 0, cascaded: 0 })
  await logActivity(db, {
    userId: opts.userId ?? null, action: 'lineage_nodes_merged', entityType: 'lineage_node', entityId: root?.id ?? null,
    details: { batchId, source: 'sibling_dup_sweep', requested: tot.merged, cascaded: tot.cascaded, passes: res.passes.length },
  }).catch(() => {})
  await afterLineageChange(db, { userId: opts.userId ?? null, source: 'lineage_merge', snapshot, batchId })
  console.log(`[sibling-dup-sweep] ${tot.merged} מוזגו (+${tot.cascaded} במפל), batch ${batchId}`)
  return res
}
