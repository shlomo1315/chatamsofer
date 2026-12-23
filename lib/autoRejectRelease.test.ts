import { describe, it, expect } from 'vitest'
import { buildApprovedRefTree } from './lineageApprovedRef'
import { planFamilyRelease, planNodeHeal, type ReleaseBen, type ReleaseNode } from './autoRejectRelease'
import { outOfRefReason, OUT_OF_REF_FAMILY_TEXT, OUT_OF_REF_NODE_REASON } from './outOfRefReason'

// 🔴 23.12 (ברנשטיין 215044611): דור 5 הוחזר לממתין, והמשפחה בדור 8 נשארה "נדחה אוטומטית".

const approved = buildApprovedRefTree([
  { key: 'r1', name: 'חתם סופר', generation: 1, parent_key: null },
  { key: 'r2', name: 'שמעון', generation: 2, parent_key: 'r1' },
  { key: 'r3', name: 'יוסף', generation: 3, parent_key: 'r2' },
  { key: 'r4', name: 'משה', generation: 4, parent_key: 'r3' },
  { key: 'r5', name: 'אביגדור', generation: 5, parent_key: 'r4' },
])
const tree = (g5: { name: string; status: string; reason?: string | null }): ReleaseNode[] => [
  ...['מרן החתם סופר זי"ע', 'שמעון', 'יוסף', 'משה'].map((name, i) => (
    { id: `n${i + 1}`, name, parent_id: i ? `n${i}` : null, generation: i + 1, status: 'verified', rejection_reason: null })),
  { id: 'n5', name: g5.name, parent_id: 'n4', generation: 5, status: g5.status, rejection_reason: g5.reason ?? null },
  ...[6, 7, 8].map(g => ({ id: `n${g}`, name: `דור${g}`, parent_id: `n${g - 1}`, generation: g, status: 'pending', rejection_reason: null })),
]
const map = (n: ReleaseNode[]) => new Map(n.map(x => [x.id, x]))
const ben = (over: Partial<ReleaseBen> = {}): ReleaseBen => ({
  id: 'b', id_number: null, full_name: null, family_name: null, eligibility_status: 'rejected',
  deep_review_reason: outOfRefReason(5, 'ברכה'), rejection_reason: OUT_OF_REF_FAMILY_TEXT,
  lineage_node_id: 'n8', lineage_chain: null, lineage_manual: null, ...over,
})

describe('planFamilyRelease', () => {
  it('🔴 הדור הוחזר לממתין ועוד לא בקובץ — יוצאת מנדחה לבדיקה מעמיקה, גם משפחה בדור 8', () => {
    const [r] = planFamilyRelease([ben()], map(tree({ name: 'ברכה', status: 'pending' })), approved)
    expect(r.status).toBe('deep_review')
    expect(r.reason).toContain('ברכה')
  })
  it('חמשת הדורות תקינים — ממתין לאישור ראשוני', () => {
    expect(planFamilyRelease([ben()], map(tree({ name: 'אביגדור', status: 'verified' })), approved))
      .toMatchObject([{ status: 'pending', reason: null }])
  })
  it('הדור עדיין נדחה — לא משתחררת', () => {
    expect(planFamilyRelease([ben()], map(tree({ name: 'ברכה', status: 'rejected' })), approved)).toEqual([])
  })
  it('דחייה ידנית של המשרד — לא נוגעים', () => {
    const nodes = map(tree({ name: 'אביגדור', status: 'verified' }))
    expect(planFamilyRelease([
      ben({ deep_review_reason: null, rejection_reason: 'המשרד החליט' }),
      ben({ deep_review_reason: 'הערה של המשרד' }),
      ben({ eligibility_status: 'approved' }),
    ], nodes, approved)).toEqual([])
  })
  it('פחות מהמינימום דורות, או בלי שיוך — לא משתחררת', () => {
    const nodes = map(tree({ name: 'אביגדור', status: 'verified' }))
    expect(planFamilyRelease([ben({ lineage_node_id: 'n5' }), ben({ lineage_node_id: null })], nodes, approved)).toEqual([])
  })
})

describe('planNodeHeal', () => {
  it('תיקון שם שהכניס את הדור לקובץ מבטל את הדחייה האוטומטית', () => {
    expect(planNodeHeal(tree({ name: 'אביגדור', status: 'rejected', reason: OUT_OF_REF_NODE_REASON }), approved)).toEqual(['n5'])
  })
  it('עדיין לא בקובץ, או דחייה ידנית — נשאר נדחה', () => {
    expect(planNodeHeal(tree({ name: 'ברכה', status: 'rejected', reason: OUT_OF_REF_NODE_REASON }), approved)).toEqual([])
    expect(planNodeHeal(tree({ name: 'אביגדור', status: 'rejected', reason: 'לא קיים' }), approved)).toEqual([])
  })
})
