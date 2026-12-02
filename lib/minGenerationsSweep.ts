// ─────────────────────────────────────────────────────────────────────────────
// בדיקה מרוכזת של כלל שבעת הדורות על כל התיקים הפתוחים (שלמה, 02.12).
//
// הכלל (lib/minGenerations) נאכף רק כשמשהו בשושלת משתנה. תיק שנכנס לפני
// הכלל (26.11), או דרך מסלול שלא בדק אותו, נשאר "ממתין לאישור ראשוני" עם
// שני דורות. כאן עוברים על כולם במצב השמור.
//
// החלוקה:
//   reject     → דור 5 ומטה. גם אם הנרשם עצמו לא נכלל בשרשרת (ועוד 1), עדיין
//                פחות משבעה. נדחה עם הסיבה של הכלל, וכך מקבל קישור לתיקון.
//   borderline → דור 6. תלוי אם הנרשם בשרשרת או לא, ובתיקים ישנים אי אפשר
//                לדעת בוודאות. לא משתנה אוטומטית, מוצג לבדיקה.
//   unknown    → אין שרשרת ואין שיוך לעץ. אין ממה לקבוע.
//
// 🔴 'approved' לא נכלל: החלטה של המשרד. 'rejected' לא נכלל: כבר סגור.
// ─────────────────────────────────────────────────────────────────────────────

import { benGeneration } from './deepReviewRecheck'
import type { GapBen, GapNode } from './deepReviewGaps'
import { MIN_GENERATIONS, tooFewReason } from './minGenerations'

/** הסטטוסים הפתוחים שהכלל חל עליהם. */
export const OPEN_STATUSES = ['pending', 'review', 'deep_review', 'docs_pending', 'docs_returned'] as const

export const SWEEP_REJECT_ACTION = 'min_generations_sweep_rejected'

export type SweepBen = GapBen & { deep_review_reason: string | null }

export interface SweepEntry { ben: SweepBen; generation: number | null }

export interface SweepPlan {
  reject: (SweepEntry & { reason: string })[]
  borderline: SweepEntry[]
  unknown: SweepEntry[]
  ok: number
}

export function planMinGenerationsSweep(bens: SweepBen[], byId: Map<string, GapNode>): SweepPlan {
  const plan: SweepPlan = { reject: [], borderline: [], unknown: [], ok: 0 }
  const open = new Set<string>(OPEN_STATUSES)
  for (const b of bens) {
    if (!open.has(String(b.eligibility_status ?? ''))) continue
    const generation = benGeneration(b, byId)
    if (generation == null) { plan.unknown.push({ ben: b, generation }); continue }
    if (generation >= MIN_GENERATIONS) { plan.ok++; continue }
    if (generation === MIN_GENERATIONS - 1) { plan.borderline.push({ ben: b, generation }); continue }
    plan.reject.push({ ben: b, generation, reason: tooFewReason(generation) })
  }
  return plan
}
