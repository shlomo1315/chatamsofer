// ─────────────────────────────────────────────────────────────────────────────
// 🔴 אישור אחד לכל המערכת (13.12, החלטות שלמה).
//
// עד היום היו שלושה מסלולי אישור, וכל אחד עדכן משהו אחר:
//   • העץ החדש: אישר בעץ + קובץ מאושר + שחרור (ברקע).
//   • "אישור יחוס" בכרטסת: אישר בעץ בלבד. לא קובץ, לא שחרור.
//   • העץ הקטן שבכרטסת: אישר צומת בודד, אישר משפחות, בלי קובץ.
// לכן אישור בכרטסת השאיר את המשפחה בבדיקה מעמיקה, והעץ "לא ידע".
//
// הכללים (שלמה, 13.12):
//   1. אישור אדם = הוא + כל מי שמעליו בשרשרת (עד המאושר הראשון). לא מי שמתחתיו.
//   2. כפילויות בשרשרת מתאחדות כמו באישור החכם (lib/lineageSmartApprove).
//   3. דור בשרשרת שנפסל → חוסם את האישור.
//   4. אב בדורות 2–5 שלא נמצא בקובץ המאושר של הרב שמרלר → עוצר. ממשיכים רק
//      בסימון מפורש של מנהל. (הנרשם עצמו — הלחיצה היא האישור המפורש.)
//   5. דורות 2–5 שאושרו נכנסים לקובץ המאושר.
//   6. אחרי האישור: afterLineageChange — מטמונים, שחרור מבדיקה מעמיקה וסיבות.
//   7. משפחה ששוחררה עוברת ל"ממתין לאישור ראשוני". אישור בעץ לא מאשר משפחה.
//
// התצוגה המקדימה והביצוע משתמשים באותה planUnifiedApproval.
// ─────────────────────────────────────────────────────────────────────────────
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { buildApprovedRefTree } from './lineageApprovedRef'
import type { RefRowLite } from './lineageApprovedTree'
import { addApprovedChainToRef, REF_MAX_GENERATION, REF_MIN_GENERATION } from './lineageApprovedRefInsert'
import type { ApproveChainStep } from './lineageApproveChain'
import { planSmartApproval, type SmartMerge, type SmartNode } from './lineageSmartApprove'
import { loadSmartInputs, runSmartApproval } from './lineageSmartApproveRun'
import { afterLineageChange, snapshotRef, type AfterChangeResult } from './lineageAfterChange'
import { ACTION_APPROVED } from './lineageNewTree'
import { logActivity } from './activityLog'
import { pathToRoot, subtreeNodeIds, type TreeNodeRow } from './lineageSync'

export interface UnifiedStep extends ApproveChainStep {
  /** אב בדורות 2–5 שאינו בקובץ המאושר — דורש סימון מפורש של מנהל. */
  outsideRef: boolean
}

export interface UnifiedPlan {
  selfId: string | null
  /** מה יאושר — מהקדום לחדש. */
  steps: UnifiedStep[]
  merges: SmartMerge[]
  mergedTotal: number
  rejected: { id: string; name: string }[]
  outside: { id: string; name: string; generation: number }[]
  /**
   * 🔴 (13.12) דורות 2–5 בשרשרת (כולל מאושרים בעץ וכולל הנבחר) שלא נמצאים בקובץ
   * המאושר. האישור מכניס אותם לקובץ. אב מתוכם = outside (מנהל, בסימון מפורש).
   */
  refMissing: { id: string; name: string; generation: number; isSelf: boolean }[]
  /** אין מה לאשר, אין מה לאחד ואין מה להכניס לקובץ. */
  alreadyApproved: boolean
}

export type UnifiedBlock = 'rejected' | 'outside_ref' | null

/** למה אי אפשר לאשר כרגע (null = אפשר). */
export function blockOf(plan: UnifiedPlan, opts: { isAdmin?: boolean; confirmOutside?: boolean }): UnifiedBlock {
  if (plan.rejected.length) return 'rejected'
  if (plan.outside.length && !(opts.isAdmin && opts.confirmOutside)) return 'outside_ref'
  return null
}

export function planUnifiedApproval(
  nodes: SmartNode[],
  refs: RefRowLite[],
  startId: string | null | undefined,
  notDup: Set<string>,
  opts: { accept?: Iterable<string>; isAdmin?: boolean } = {},
): UnifiedPlan {
  const smart = planSmartApproval(nodes, startId, notDup, opts)
  const byId = new Map(nodes.map(n => [n.id, n]))
  const renamed = new Map(smart.merges.filter(m => m.selected).map(m => [m.keepId, m.suggestedName]))
  const resolve = (id: string | null | undefined) => {
    let cur = id ?? null
    for (let i = 0; cur && i < 200 && smart.mergedInto[cur]; i++) cur = smart.mergedInto[cur]
    return cur
  }
  const nameOf = (id: string | null) => (id ? renamed.get(id) ?? byId.get(id)?.name ?? null : null)

  const lookup = refs.length ? buildApprovedRefTree(refs) : null
  const steps: UnifiedStep[] = smart.steps.map((s, i) => {
    let outsideRef = false
    if (lookup && !s.isSelf && s.generation >= REF_MIN_GENERATION && s.generation <= REF_MAX_GENERATION) {
      const parentName = i > 0 ? smart.steps[i - 1].name : nameOf(resolve(byId.get(s.id)?.parent_id))
      outsideRef = !lookup(s.name, s.generation, parentName)
    }
    return { ...s, outsideRef }
  })
  // כל השרשרת (גם מה שכבר מאושר בעץ): מי בדורות 2–5 חסר בקובץ המאושר.
  const refMissing: UnifiedPlan['refMissing'] = []
  if (lookup && smart.selfId) {
    const seen = new Set<string>()
    for (let cur: string | null = smart.selfId; cur && !seen.has(cur); cur = resolve(byId.get(cur)?.parent_id)) {
      seen.add(cur)
      const node = byId.get(cur)
      if (!node) break
      if (node.generation < REF_MIN_GENERATION || node.generation > REF_MAX_GENERATION) continue
      const name = nameOf(cur) ?? node.name
      if (!lookup(name, node.generation, nameOf(resolve(node.parent_id)))) {
        refMissing.push({ id: cur, name, generation: node.generation, isSelf: cur === smart.selfId })
      }
    }
    refMissing.reverse()
  }
  const outside = [
    ...steps.filter(s => s.outsideRef).map(s => ({ id: s.id, name: s.name, generation: s.generation })),
    ...refMissing.filter(m => !m.isSelf && !steps.some(s => s.id === m.id)).map(m => ({ id: m.id, name: m.name, generation: m.generation })),
  ].sort((a, b) => a.generation - b.generation)
  return {
    selfId: smart.selfId,
    steps,
    merges: smart.merges,
    mergedTotal: smart.mergedTotal,
    rejected: smart.rejected,
    outside,
    refMissing,
    alreadyApproved: !smart.steps.length && !smart.merges.some(m => m.selected) && !refMissing.length,
  }
}

// ── מסד ──────────────────────────────────────────────────────────────────────

export interface UnifiedStart { nodeId?: string | null; beneficiaryId?: string | null; generation?: number | null }

/**
 * הצומת שממנו מאשרים: מזהה צומת ישיר, או צומת המשפחה, או — מצ'יפ של דור
 * בכרטסת — הצומת שבאותו דור על המסלול של המשפחה בעץ.
 */
export async function resolveStartNode(db: SupabaseClient, start: UnifiedStart, nodes?: TreeNodeRow[]): Promise<string | null> {
  if (start.nodeId) return start.nodeId
  if (!start.beneficiaryId) return null
  const { data } = await db.from('beneficiaries').select('lineage_node_id').eq('id', start.beneficiaryId).maybeSingle()
  const own = (data as { lineage_node_id?: string | null } | null)?.lineage_node_id ?? null
  if (!own || start.generation == null) return own
  const all = nodes ?? (await fetchAllRows<TreeNodeRow>((f, t) => db.from('lineage_nodes')
    .select('id, name, parent_id, generation, status, relation').range(f, t))).rows
  return pathToRoot(all, own).find(n => n.generation === start.generation)?.id ?? null
}

async function loadInputs(db: SupabaseClient) {
  const [smart, refs] = await Promise.all([
    loadSmartInputs(db),
    fetchAllRows<RefRowLite>((f, t) => db.from('lineage_approved_ref').select('key, name, generation, parent_key').range(f, t)),
  ])
  if (smart.error || refs.error) throw new Error('שגיאה בטעינת העץ או הקובץ המאושר')
  return { nodes: smart.nodes, notDup: smart.notDup, refs: refs.rows }
}

export interface UnifiedPreview extends UnifiedPlan {
  startId: string | null
  /** משפחות בבדיקה מעמיקה שרשומות תחת האדם (ייבדקו מחדש אחרי האישור). */
  deepUnder: number
}

export async function previewUnifiedApproval(
  db: SupabaseClient, start: UnifiedStart, opts: { isAdmin?: boolean; accept?: Iterable<string> } = {},
): Promise<UnifiedPreview> {
  const { nodes, notDup, refs } = await loadInputs(db)
  const startId = await resolveStartNode(db, start, nodes as TreeNodeRow[])
  const plan = planUnifiedApproval(nodes, refs, startId, notDup, opts)
  let deepUnder = 0
  if (plan.selfId) {
    const under = [...subtreeNodeIds(nodes as TreeNodeRow[], startId as string)]
    for (let i = 0; i < under.length; i += 200) {
      const { count } = await db.from('beneficiaries').select('id', { count: 'exact', head: true })
        .eq('eligibility_status', 'deep_review').in('lineage_node_id', under.slice(i, i + 200))
      deepUnder += count ?? 0
    }
  }
  return { ...plan, startId, deepUnder }
}

export interface UnifiedRunResult {
  ok: boolean
  code?: Exclude<UnifiedBlock, null> | 'not_found' | 'already' | 'failed'
  error?: string
  plan?: UnifiedPlan
  batchId?: string
  selfId?: string
  approved: string[]
  merged: number
  movedFamilies: number
  refAdded: number
  after?: AfterChangeResult
}

const BLOCK_TEXT: Record<Exclude<UnifiedBlock, null>, string> = {
  rejected: 'יש בשרשרת דור שנפסל. אי אפשר לאשר',
  outside_ref: 'יש בשרשרת דור (2–5) שלא נמצא בקובץ המאושר. רק מנהל יכול לאשר אותו, בסימון מפורש',
}

/** האישור עצמו. ראו את הכללים בראש הקובץ. */
export async function runUnifiedApproval(
  db: SupabaseClient,
  start: UnifiedStart,
  opts: {
    userId?: string | null
    isAdmin?: boolean
    accept?: Iterable<string>
    confirmOutside?: boolean
    /** מאיזה מסך: new-tree / beneficiary / branch / chip */
    from: string
    beneficiaryId?: string | null
    selfName?: string
  },
): Promise<UnifiedRunResult> {
  const none = { approved: [], merged: 0, movedFamilies: 0, refAdded: 0 }
  let inputs: Awaited<ReturnType<typeof loadInputs>>
  try { inputs = await loadInputs(db) } catch (e) {
    return { ok: false, code: 'failed', error: e instanceof Error ? e.message : String(e), ...none }
  }
  const startId = await resolveStartNode(db, start, inputs.nodes as TreeNodeRow[])
  if (!startId) return { ok: false, code: 'not_found', error: 'האדם לא נמצא בעץ', ...none }

  const accept = [...(opts.accept ?? [])]
  const plan = planUnifiedApproval(inputs.nodes, inputs.refs, startId, inputs.notDup, { accept, isAdmin: opts.isAdmin })
  const block = blockOf(plan, opts)
  if (block) return { ok: false, code: block, error: BLOCK_TEXT[block], plan, ...none }
  if (plan.alreadyApproved) return { ok: false, code: 'already', error: 'כבר מאושר', plan, ...none }

  const snapshot = await snapshotRef(db)
  // ⚠️ הכול כבר מאושר בעץ ורק חסר בקובץ → אין מה לאשר בעץ, רק להכניס לקובץ.
  const treeWork = plan.steps.length > 0 || plan.merges.some(m => m.selected)
  const run = treeWork
    ? await runSmartApproval(db, { startNodeId: startId, userId: opts.userId ?? null, isAdmin: opts.isAdmin, accept, source: 'staff' })
    : { ok: true, batchId: randomUUID(), plan: { selfId: plan.selfId }, approved: [] as string[], merged: 0, movedFamilies: 0, error: undefined }
  if (!run.ok) return { ok: false, code: 'failed', error: run.error ?? 'האישור נכשל', plan, ...none }
  const selfId = run.plan.selfId ?? startId

  // דורות 2–5 שאושרו → הקובץ המאושר.
  let refAdded: { id: string; key: string }[] = []
  let refSkipped: { id: string; reason: string }[] = []
  let refError: string | null = null
  try {
    const r = await addApprovedChainToRef(db, selfId)
    refAdded = r.approved
    refSkipped = r.skipped.filter(s => s.reason !== 'כבר מאושר')
  } catch (e) {
    refError = e instanceof Error ? e.message : String(e)
    console.error('[approveUnified] approved_ref:', refError)
  }

  const after = await afterLineageChange(db, {
    userId: opts.userId ?? null, source: `approve:${opts.from}`, snapshot, batchId: run.batchId, resyncIds: [selfId],
  })

  // ⚠️ אותו מבנה רישום שביטול האצווה בעץ החדש קורא (batchId, refAdded).
  await logActivity(db, {
    userId: opts.userId ?? null, action: ACTION_APPROVED, entityType: 'lineage_node', entityId: selfId,
    details: {
      batchId: run.batchId, selfId, selfName: opts.selfName ?? inputs.nodes.find(n => n.id === selfId)?.name ?? '',
      ids: run.approved, count: run.approved.length, merged: run.merged, movedFamilies: run.movedFamilies,
      refAdded: refAdded.map(a => a.key), refSkipped, ...(refError ? { refError } : {}),
      outsideConfirmed: plan.outside.map(o => o.id), released: after.released,
      from: opts.from, ...(opts.beneficiaryId ? { beneficiaryId: opts.beneficiaryId } : {}),
    },
  })
  if (refAdded.length) {
    await logActivity(db, {
      userId: opts.userId ?? null, action: 'lineage_approved_add', entityType: 'lineage_approved_ref',
      details: { mode: `approve:${opts.from}`, batchId: run.batchId, nodeIds: refAdded.map(a => a.id) },
    })
  }

  return {
    ok: true, plan, batchId: run.batchId, selfId, approved: run.approved, merged: run.merged,
    movedFamilies: run.movedFamilies, refAdded: refAdded.length, after,
  }
}
