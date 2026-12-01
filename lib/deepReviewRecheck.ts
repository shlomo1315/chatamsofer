// ─────────────────────────────────────────────────────────────────────────────
// חישוב מחדש מרוכז לכל המשפחות בבדיקה מעמיקה (שלמה, 24.11).
//
// אותו שער כמו ברישום, בעריכה ובשיוך (classifyLineage: שם, דור והורה מול
// הקובץ המאושר), על המצב השמור של כל כרטסת:
//   עוברת  → 'pending' והסיבה נמחקת (מי שהסדיר היום את סדר הדורות).
//   נכשלת  → נשארת בבדיקה מעמיקה, והסיבה מתעדכנת למצב הנוכחי.
//
// 🔴 כרטסת שהסיבה שלה הוקלדה ע"י המזכירות (לא נכתבה ע"י השער) לא נוגעים בה:
// היא בבדיקה מעמיקה מסיבה אחרת, ותקינות הדורות לא משחררת אותה.
//
// כאן רק החלוקה הטהורה, כדי שתיבדק בלי מסד. הנתיב:
// /api/admin/lineage/deep-review-recheck
// ─────────────────────────────────────────────────────────────────────────────

import type { ApprovedRefTreeLookup } from './lineageApprovedRef'
import { classifyLineage, type GapBen, type GapNode } from './deepReviewGaps'
import { gateReasonOf, isAutoDeepReason } from './earlyLineageGate'
import { registrantGeneration, tooFewGenerations, tooFewReason } from './minGenerations'

/** נרשם ב-activity_log לכל כרטסת ששוחררה ל"ממתין" בחישוב המרוכז. */
export const RECHECK_RELEASE_ACTION = 'deep_review_recheck_released'

export type RecheckBen = GapBen & { deep_review_reason: string | null }

export interface RecheckPlan {
  /** עוברות את הבדיקה: יעברו ל"ממתין". */
  release: RecheckBen[]
  /** נשארות בבדיקה מעמיקה, והסיבה השמורה שונה מהמצב הנוכחי. */
  reasonUpdate: { ben: RecheckBen; reason: string }[]
  /** נשארות בבדיקה מעמיקה, והסיבה כבר נכונה. */
  unchanged: RecheckBen[]
  /** בבדיקה מעמיקה מסיבה שהמזכירות הקלידה: לא נוגעים. */
  manual: RecheckBen[]
}

/**
 * דור הכרטסת: הגבוה מבין השרשרת השמורה לבין הצומת המשויך בעץ ועוד הדורות
 * שהוקלדו ידנית מתחתיו. null כשאין שום נתון (אז אין קביעה).
 */
export function benGeneration(b: GapBen, byId: Map<string, GapNode>): number | null {
  const fromChain = registrantGeneration(b.lineage_chain)
  const node = b.lineage_node_id ? byId.get(b.lineage_node_id) : null
  const manual = Array.isArray(b.lineage_manual) ? b.lineage_manual.filter(m => String(m ?? '').trim()).length : 0
  const fromNode = node ? node.generation + manual : null
  if (fromChain == null) return fromNode
  return fromNode == null ? fromChain : Math.max(fromChain, fromNode)
}

export function planDeepReviewRecheck(
  bens: RecheckBen[],
  byId: Map<string, GapNode>,
  approved: ApprovedRefTreeLookup,
): RecheckPlan {
  const plan: RecheckPlan = { release: [], reasonUpdate: [], unchanged: [], manual: [] }
  for (const b of bens) {
    if (b.eligibility_status !== 'deep_review') continue
    const cur = String(b.deep_review_reason ?? '').trim()
    if (cur && !isAutoDeepReason(cur)) { plan.manual.push(b); continue }
    const finding = classifyLineage(b, byId, approved)
    // 🔴 שבעה דורות לפחות: סדר דורות שעובר את השער אבל קצר מ-7 לא משתחרר.
    const generation = benGeneration(b, byId)
    const reason = finding ? gateReasonOf(finding)
      : tooFewGenerations(generation) ? tooFewReason(generation as number)
      : null
    if (reason === null) { plan.release.push(b); continue }
    if (reason === cur) plan.unchanged.push(b)
    else plan.reasonUpdate.push({ ben: b, reason })
  }
  return plan
}

/** שם לתצוגה: משפחה ואז פרטי. */
export const benName = (b: { family_name: string | null; full_name: string | null }) =>
  [b.family_name, b.full_name].map(s => String(s ?? '').trim()).filter(Boolean).join(' ') || '(ללא שם)'
