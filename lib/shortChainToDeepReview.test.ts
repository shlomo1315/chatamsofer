import { describe, it, expect } from 'vitest'
import { planShortChainToDeepReview } from './shortChainToDeepReview'
import { isAutoDeepReason } from './earlyLineageGate'
import type { GapBen, GapNode } from './deepReviewGaps'

// 03.12: משפחה בדור 6 ישבה ב"ממתין לאישור ראשוני". כל קצר מ-7 → בדיקה מעמיקה.

const NODES: GapNode[] = Array.from({ length: 8 }, (_, i) => ({
  id: `n${i + 1}`, name: `דור ${i + 1}`, parent_id: i ? `n${i}` : null, generation: i + 1,
}))
const byId = new Map(NODES.map(n => [n.id, n]))
const ben = (id: string, status: string, node: string | null): GapBen => ({
  id, id_number: null, full_name: id, family_name: null, eligibility_status: status, lineage_node_id: node,
})

describe('planShortChainToDeepReview', () => {
  it('ממתין בדור 5 → בדיקה מעמיקה עם סיבה אוטומטית', () => {
    const p = planShortChainToDeepReview([ben('a', 'pending', 'n5')], byId)
    expect(p.map(m => m.ben.id)).toEqual(['a'])
    expect(p[0].generation).toBe(5)
    expect(isAutoDeepReason(p[0].reason)).toBe(true)
  })

  it('גם "בבדיקה" ודור 3', () => {
    expect(planShortChainToDeepReview([ben('b', 'review', 'n3')], byId)).toHaveLength(1)
  })

  // 🔴 03.12 ערב: דור 6 נשאר בממתין לאישור ראשוני בינתיים.
  it('דור 6 לא זז', () => {
    expect(planShortChainToDeepReview([ben('f', 'pending', 'n6')], byId)).toHaveLength(0)
  })

  it('דור 7 ומעלה לא זז', () => {
    expect(planShortChainToDeepReview([ben('c', 'pending', 'n7'), ben('d', 'pending', 'n8')], byId)).toHaveLength(0)
  })

  it('מאושר, נדחה, מעגל תיקון ובדיקה מעמיקה — לא נוגעים', () => {
    const p = planShortChainToDeepReview(
      ['approved', 'rejected', 'docs_pending', 'docs_returned', 'deep_review'].map((s, i) => ben(`x${i}`, s, 'n2')), byId)
    expect(p).toHaveLength(0)
  })

  it('בלי שרשרת ובלי צומת — אין ממה לקבוע, לא זז', () => {
    expect(planShortChainToDeepReview([ben('e', 'pending', null)], byId)).toHaveLength(0)
  })
})
