// ─────────────────────────────────────────────────────────────────────────────
// 🔴 23.12 (שלמה): "אם אישרתי או החזרתי לממתין — שייצא מהנדחה אוטומטית".
//
// הבאג (ברנשטיין 215044611): דור 5 נדחה אוטומטית כי אינו בקובץ המאושר, והמשפחה
// (דור 8) נדחתה בגללו. "החזר לממתין" החזיר את הצומת, אבל חיפש רק משפחות
// שמקושרות ישירות לצומת שהוחזר — והמשפחה נשארה "נדחה אוטומטית" בלי שום סיבה.
//
// כאן הצד ההפוך של lib/outOfRefRejection, ורץ אחרי כל שינוי בעץ (afterLineageChange):
//   1. צומת שנדחה אוטומטית, ועכשיו (אחרי תיקון שם) הוא כן בקובץ → ממתין.
//   2. משפחה שנדחתה אוטומטית ואין יותר דור נדחה במסלול שלה → יוצאת מ"נדחה":
//      חמשת הדורות תקינים  → "ממתין לאישור ראשוני"
//      יש דור שעוד לא בקובץ → "בדיקה מעמיקה" עם הסיבה. כשהדור יאושר,
//      autoReleaseDeepReview מעביר אותה לבד ל"ממתין לאישור ראשוני".
//
// ⚠️ דחייה ידנית (של המשרד) לא נוגעים בה: רק סיבות "מחוץ לקובץ" שהמערכת כתבה.
// ⚠️ best-effort: כשל בטעינה = לא משחררים כלום.
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { gateReasonOf, loadApprovedRefStrict } from './earlyLineageGate'
import { classifyLineage, pathFromRoot, type GapBen, type GapNode } from './deepReviewGaps'
import { benGeneration } from './deepReviewRecheck'
import { tooFewGenerations } from './minGenerations'
import { isOutOfRefReason, OUT_OF_REF_FAMILY_TEXT, OUT_OF_REF_NODE_REASON } from './outOfRefReason'
import { EARLY_DEPTH } from './lineageDeviation'
import type { ApprovedRefTreeLookup } from './lineageApprovedRef'
import { logActivity } from './activityLog'

export const AUTO_REJECT_RELEASED_ACTION = 'auto_reject_released'

export type ReleaseNode = GapNode & { rejection_reason?: string | null }
export type ReleaseBen = GapBen & { deep_review_reason: string | null; rejection_reason: string | null }

/** נדחתה ע"י המערכת בגלל דור שמחוץ לקובץ (ולא בהחלטה של המשרד). */
export function isOutOfRefRejection(b: Pick<ReleaseBen, 'eligibility_status' | 'deep_review_reason' | 'rejection_reason'>): boolean {
  if (b.eligibility_status !== 'rejected') return false
  const deep = String(b.deep_review_reason ?? '').trim()
  return deep ? isOutOfRefReason(deep) : String(b.rejection_reason ?? '').trim() === OUT_OF_REF_FAMILY_TEXT
}

/** צמתים שנדחו אוטומטית וכבר אין סיבה לדחייה. מלמעלה למטה: האב קודם לילד. */
export function planNodeHeal(nodes: ReleaseNode[], approved: ApprovedRefTreeLookup): string[] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const healed = new Set<string>()
  const auto = nodes.filter(n => n.status === 'rejected' && n.rejection_reason === OUT_OF_REF_NODE_REASON && n.parent_id)
    .sort((a, b) => a.generation - b.generation)
  for (const n of auto) {
    const parent = byId.get(n.parent_id as string)
    if (!parent || (parent.status === 'rejected' && !healed.has(parent.id))) continue
    // דור 6 ומעלה נדחה רק בירושה מאביו; דורות 2–5 — רק אם הם עכשיו בקובץ, במקומם.
    if (n.generation > EARLY_DEPTH || approved(n.name, n.generation, parent.name)) healed.add(n.id)
  }
  return [...healed]
}

export interface FamilyRelease { ben: ReleaseBen; status: 'pending' | 'deep_review'; reason: string | null }

export function planFamilyRelease(bens: ReleaseBen[], byId: Map<string, ReleaseNode>, approved: ApprovedRefTreeLookup): FamilyRelease[] {
  const out: FamilyRelease[] = []
  for (const b of bens) {
    if (!b.lineage_node_id || !isOutOfRefRejection(b)) continue
    const path = pathFromRoot(b.lineage_node_id, byId)
    if (!path || path.some(n => n.status === 'rejected')) continue
    if (tooFewGenerations(benGeneration(b, byId))) continue
    const finding = classifyLineage(b, byId, approved)
    out.push({ ben: b, status: finding ? 'deep_review' : 'pending', reason: finding ? gateReasonOf(finding) : null })
  }
  return out
}

export interface AutoRejectReleaseResult { nodes: number; families: number }

export async function releaseAutoRejected(
  db: SupabaseClient, opts: { userId?: string | null; source: string },
): Promise<AutoRejectReleaseResult> {
  const res: AutoRejectReleaseResult = { nodes: 0, families: 0 }
  try {
    const [nodes, bens, approved] = await Promise.all([
      fetchAllRows<ReleaseNode>((f, t) => db.from('lineage_nodes')
        .select('id, name, parent_id, generation, status, rejection_reason').order('id').range(f, t)),
      fetchAllRows<ReleaseBen>((f, t) => db.from('beneficiaries')
        .select('id, id_number, full_name, family_name, eligibility_status, deep_review_reason, rejection_reason, lineage_node_id, lineage_chain, lineage_manual')
        .eq('eligibility_status', 'rejected').order('id').range(f, t)),
      loadApprovedRefStrict(db),
    ])
    if (nodes.error || bens.error || !approved) return res

    const byId = new Map(nodes.rows.map(n => [n.id, n]))
    const now = new Date().toISOString()
    for (const id of planNodeHeal(nodes.rows, approved)) {
      const { data, error } = await db.from('lineage_nodes')
        .update({ status: 'pending', rejection_reason: null, rejected_at: null, rejected_by: null, updated_at: now })
        .eq('id', id).eq('status', 'rejected').select('id')
      if (error || !data?.length) continue
      res.nodes++
      const n = byId.get(id)
      if (n) byId.set(id, { ...n, status: 'pending', rejection_reason: null })
    }

    for (const r of planFamilyRelease(bens.rows, byId, approved)) {
      const { data, error } = await db.from('beneficiaries')
        .update({
          eligibility_status: r.status, deep_review_reason: r.reason,
          rejection_reason: null, rejected_at: null, rejected_by: null, updated_at: now,
        })
        .eq('id', r.ben.id).eq('eligibility_status', 'rejected').select('id')
      if (error || !data?.length) continue   // הסטטוס השתנה בינתיים
      res.families++
      await logActivity(db, {
        userId: opts.userId ?? null, action: AUTO_REJECT_RELEASED_ACTION, entityType: 'beneficiary', entityId: r.ben.id,
        details: { to: r.status, reason: r.reason, prevReason: r.ben.deep_review_reason ?? null, source: opts.source },
      })
    }
  } catch (e) {
    console.error('[auto-reject-release]', e instanceof Error ? e.message : e)
  }
  return res
}
