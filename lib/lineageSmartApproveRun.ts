// ─────────────────────────────────────────────────────────────────────────────
// ביצוע "האישור החכם" מול המסד — ראו lib/lineageSmartApprove.ts לכלל עצמו.
//
// סדר הביצוע:
//   1. מחשבים מחדש את התוכנית מהעץ הטרי (לא סומכים על מה שהדפדפן ראה).
//   2. מאחדים את הכפילויות שנבחרו, מלמעלה למטה, דרך mergeWithCascade — אותו
//      מנוע של מרכז המיזוג, עם אותו batchId, כך שהביטול מחזיר הכול.
//   3. מאשרים את השרשרת מהצומת שבו האדם יושב אחרי האיחוד.
//   4. מרעננים את סדר הדורות של המשפחות שמתחת לכל צומת שאוחד.
//
// 🔴 אצווה אחת = batchId אחד: approval_note של הצמתים שאושרו (batchNote) וגם
// lineage_merge_log.batch_id. כך "בטל" ביומן מחזיר גם את האישורים וגם את
// האיחודים בלחיצה אחת (undoSmartApproval).
// ─────────────────────────────────────────────────────────────────────────────
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { invalidateLineageCache, resyncSubtree, type TreeNodeRow } from './lineageSync'
import { mergeWithCascade, recalcGenerations, undoMergeBatch } from './lineageMerge'
import { planApproveChain } from './lineageApproveChain'
import { batchNote } from './lineageNewTree'
import { pairKey } from './lineageDupGroups'
import { planSmartApproval, selectedMerges, type SmartNode, type SmartPlan } from './lineageSmartApprove'

const COLS = 'id, name, parent_id, generation, status, relation'
const CHUNK = 200

export async function loadSmartInputs(db: SupabaseClient) {
  const [nodes, nd] = await Promise.all([
    fetchAllRows<SmartNode>((f, t) => db.from('lineage_nodes').select(COLS).order('id').range(f, t)),
    fetchAllRows<{ node_a: string; node_b: string }>((f, t) =>
      db.from('lineage_not_duplicates').select('node_a, node_b').range(f, t)),
  ])
  const notDup = new Set(nd.rows.map(p => pairKey(p.node_a, p.node_b)))
  return { nodes: nodes.rows, notDup, error: nodes.error || nd.error || null }
}

export interface SmartRunResult {
  ok: boolean
  error?: string
  batchId: string
  plan: SmartPlan
  /** צמתים שאושרו בפועל. */
  approved: string[]
  /** צמתים שנעלמו באיחוד (כולל המפל). */
  merged: number
  /** משפחות שעברו לצומת אחר באיחוד. */
  movedFamilies: number
}

export async function runSmartApproval(
  db: SupabaseClient,
  opts: {
    startNodeId: string
    userId?: string | null
    isAdmin?: boolean
    accept?: Iterable<string>
    /** approval_source לצמתים שמתאשרים */
    source?: 'staff' | 'family'
    /** אישור משפחה מכרטסת: גם צומת שנדחה בעבר מתאשר (כמו שהיה תמיד). */
    allowRejected?: boolean
  },
): Promise<SmartRunResult> {
  const batchId = randomUUID()
  const loaded = await loadSmartInputs(db)
  const empty = (error: string, plan?: SmartPlan): SmartRunResult =>
    ({ ok: false, error, batchId, plan: plan ?? { selfId: null, steps: [], merges: [], mergedInto: {}, rejected: [], mergedTotal: 0 }, approved: [], merged: 0, movedFamilies: 0 })
  if (loaded.error) return empty('שגיאה בטעינת העץ')

  const plan = planSmartApproval(loaded.nodes, opts.startNodeId, loaded.notDup, { accept: opts.accept, isAdmin: opts.isAdmin })
  if (plan.rejected.length && !opts.allowRejected) return empty('יש בשרשרת דור שנדחה. אי אפשר לאשר', plan)

  // ── 2) האיחודים ──
  let merged = 0, movedFamilies = 0
  const touched: string[] = []
  for (const m of selectedMerges(plan)) {
    try {
      const r = await mergeWithCascade(db, {
        keepId: m.keepId, mergeIds: m.mergeIds, batchId, userId: opts.userId ?? null,
        names: { [m.keepId]: m.suggestedName }, cascadeDown: true, cascadeUp: false, skipRecalc: true,
      })
      merged += r.mergedCount
      movedFamilies += r.reassignedBeneficiaries
      touched.push(m.keepId)
    } catch (e) {
      console.error('[smartApprove] merge failed:', e)
    } finally {
      // ⚠️ loadCascadePlan קורא מהמטמון — בלי לפסול אותו, המיזוג הבא היה מתכנן על עץ ישן.
      invalidateLineageCache()
    }
  }

  // ── 3) האישור — מהעץ שאחרי האיחוד ──
  let nodes = loaded.nodes
  if (touched.length) {
    const fresh = await fetchAllRows<SmartNode>((f, t) => db.from('lineage_nodes').select(COLS).order('id').range(f, t))
    if (!fresh.error) nodes = fresh.rows
    await recalcGenerations(db, touched[0]).catch(e => console.error('[smartApprove] recalc failed:', e))
  }
  const byId = new Map(nodes.map(n => [n.id, n]))
  const selfId = plan.selfId && byId.has(plan.selfId) ? plan.selfId : opts.startNodeId
  const steps = planApproveChain(byId, selfId)
  const ids = steps.map(s => s.id)
  const at = new Date().toISOString()
  const patch = {
    status: 'verified', approval_source: opts.source ?? 'staff', approved_at: at, approved_by: opts.userId ?? null,
    approval_note: batchNote(batchId, selfId), updated_at: at,
    rejection_reason: null, rejected_at: null, rejected_by: null,
  }
  const approved: string[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    let q = db.from('lineage_nodes').update(patch).in('id', ids.slice(i, i + CHUNK))
    // ⚠️ לא דורסים מי שאושר בינתיים ע"י אחר; ופסול רק כשהותר במפורש.
    q = opts.allowRejected ? q.neq('status', 'verified') : q.eq('status', 'pending')
    const { data, error } = await q.select('id')
    if (error) {
      invalidateLineageCache()
      return { ok: false, error: error.message, batchId, plan, approved, merged, movedFamilies }
    }
    approved.push(...((data ?? []) as { id: string }[]).map(r => r.id))
  }
  invalidateLineageCache()

  // ── 4) סדר הדורות של המשפחות שמתחת לכל צומת שאוחד (השם יכול היה להשתנות) ──
  if (touched.length) {
    const fresh = await fetchAllRows<TreeNodeRow>((f, t) => db.from('lineage_nodes').select(COLS).range(f, t))
    if (!fresh.error) {
      for (const id of touched) {
        await resyncSubtree(db, fresh.rows, id).catch(e => console.error('[smartApprove] resync failed:', e))
      }
    }
  }

  return { ok: true, batchId, plan: { ...plan, selfId }, approved, merged, movedFamilies }
}

/**
 * ביטול אצווה של אישור חכם: האיחודים חוזרים למקומם (undoMergeBatch).
 * החזרת הצמתים שאושרו לממתין נעשית ע"י הקורא (עם שומר הענף המאושר).
 */
export async function undoSmartMerges(db: SupabaseClient, batchId: string): Promise<number> {
  const restored = await undoMergeBatch(db, batchId)
  if (restored) invalidateLineageCache()
  return restored
}
