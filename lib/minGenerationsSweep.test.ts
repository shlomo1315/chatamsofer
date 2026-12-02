import { describe, it, expect } from 'vitest'
import { planMinGenerationsSweep, type SweepBen } from './minGenerationsSweep'
import type { GapNode } from './deepReviewGaps'

// בדיקת שבעת הדורות המרוכזת (02.12): משפחה ב"ממתין" עם שני דורות נדחית,
// דור 6 נשאר לבדיקה (ייתכן שהנרשם עצמו חסר בשרשרת), ומאושרים לא נוגעים.

const NODES: GapNode[] = Array.from({ length: 8 }, (_, i) => ({
  id: `n${i + 1}`, name: `דור ${i + 1}`, parent_id: i ? `n${i}` : null, generation: i + 1,
}))
const byId = new Map(NODES.map(n => [n.id, n]))

const ben = (id: string, status: string, node: string | null, chain?: { generation: number; name: string }[]): SweepBen => ({
  id, id_number: null, full_name: id, family_name: null, eligibility_status: status,
  lineage_node_id: node, lineage_chain: chain ?? null, deep_review_reason: null,
})

describe('planMinGenerationsSweep', () => {
  it('ממתין עם שני דורות → נדחה עם הסיבה של הכלל', () => {
    const p = planMinGenerationsSweep([ben('a', 'pending', 'n2')], byId)
    expect(p.reject).toHaveLength(1)
    expect(p.reject[0].generation).toBe(2)
    expect(p.reject[0].reason).toBe('פחות משבעה דורות (דווח דור 2, המינימום הוא דור 7)')
  })

  it('דור 6 → לבדיקה ידנית, לא נדחה', () => {
    const p = planMinGenerationsSweep([ben('b', 'pending', 'n6')], byId)
    expect(p.reject).toHaveLength(0)
    expect(p.borderline.map(e => e.ben.id)).toEqual(['b'])
  })

  it('שבעה דורות ומעלה תקין, גם כשהשרשרת ארוכה מהצומת', () => {
    const chain = Array.from({ length: 8 }, (_, i) => ({ generation: i + 1, name: `דור ${i + 1}` }))
    const p = planMinGenerationsSweep([ben('c', 'deep_review', 'n7'), ben('d', 'pending', 'n3', chain)], byId)
    expect(p.ok).toBe(2)
    expect(p.reject).toHaveLength(0)
  })

  it('מאושר ונדחה לא נבדקים', () => {
    const p = planMinGenerationsSweep([ben('e', 'approved', 'n2'), ben('f', 'rejected', 'n2')], byId)
    expect(p.reject).toHaveLength(0)
    expect(p.ok + p.borderline.length + p.unknown.length).toBe(0)
  })

  it('בלי שרשרת ובלי שיוך → לא ידוע', () => {
    const p = planMinGenerationsSweep([ben('g', 'pending', null)], byId)
    expect(p.unknown).toHaveLength(1)
  })
})
