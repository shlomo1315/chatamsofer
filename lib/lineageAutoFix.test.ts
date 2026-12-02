import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// האזור האישי (/api/portal/lineage-fix): תיקון תקין עובר לממתין לאישור ראשוני, תיקון לא תקין לא עובר.
// ההחלה על העץ והשער מול הקובץ המאושר מוחלפים בנתוני דמה; הסטטוס נקבע בלוגיקה האמיתית.
const applyChain = vi.fn()
const earlyGate = vi.fn()
let tree: { id: string; parent_id: string | null; generation: number; name: string; relation: string | null }[] = []

vi.mock('@/app/api/admin/lineage/requests/route', () => ({ applyChain: (...a: unknown[]) => applyChain(...a) }))
vi.mock('./earlyLineageGate', () => ({ earlyLineageGate: (...a: unknown[]) => earlyGate(...a) }))
vi.mock('./fetchAllRows', () => ({ fetchAllRows: async () => ({ rows: tree }) }))
vi.mock('./lineageChainSave', () => ({ syncPathRelations: async () => ({ updated: 0, conflicts: [] }) }))
vi.mock('./lineageSync', () => ({ invalidateLineageCache: () => {} }))

import { autoApplyLineageFix } from './lineageAutoFix'

const nodes = (gens: number[]) => gens.map((g, i) => ({
  id: `n${g}`, parent_id: i ? `n${gens[i - 1]}` : null, generation: g, name: `שם${g}`, relation: g > 1 ? 'son' : null,
}))
const chainOf = (n: number) => Array.from({ length: n }, (_, i) => ({ generation: i + 1, name: `שם${i + 1}`, relation: i ? 'son' : null }))

function fakeDb(status: string, reason: string | null = null) {
  const updates: Record<string, unknown>[] = []
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { eligibility_status: status, deep_review_reason: reason } }) }) }),
      update: (row: Record<string, unknown>) => ({ eq: async () => { updates.push(row); return { error: null } } }),
    }),
  }
  return { db: db as unknown as SupabaseClient, updates }
}

beforeEach(() => {
  applyChain.mockReset()
  earlyGate.mockReset()
  earlyGate.mockResolvedValue({ deep: false })
})

describe('תיקון באזור האישי — לאן הכרטסת חוזרת', () => {
  it('שבעה דורות רצופים ותואמים לקובץ המאושר: עוברת לממתין לאישור ראשוני', async () => {
    tree = nodes([1, 2, 3, 4, 5, 6, 7])
    applyChain.mockResolvedValue({ movedTo: 'n7' })
    const { db, updates } = fakeDb('deep_review')
    const r = await autoApplyLineageFix(db, 'b1', chainOf(7))
    expect(r).toMatchObject({ applied: true, needsReview: false, tooFew: false })
    expect(updates).toEqual([{ eligibility_status: 'pending' }])
  })

  it('דילוג דורות בעץ: נשארת בבדיקה מעמיקה ולא עוברת', async () => {
    tree = nodes([1, 2, 4, 5, 6, 7, 8])
    applyChain.mockResolvedValue({ movedTo: 'n8' })
    const { db, updates } = fakeDb('deep_review')
    const r = await autoApplyLineageFix(db, 'b1', chainOf(8))
    expect(r.needsReview).toBe(true)
    expect(updates).toEqual([{ eligibility_status: 'deep_review' }])
  })

  it('דורות 2–5 לא תואמים לקובץ המאושר: בדיקה מעמיקה ולא ממתין', async () => {
    tree = nodes([1, 2, 3, 4, 5, 6, 7])
    applyChain.mockResolvedValue({ movedTo: 'n7' })
    earlyGate.mockResolvedValue({ deep: true })
    const { db, updates } = fakeDb('deep_review')
    await autoApplyLineageFix(db, 'b1', chainOf(7))
    expect(updates).toEqual([{ eligibility_status: 'deep_review' }])
  })

  it('פחות משבעה דורות: נדחית ולא עוברת', async () => {
    tree = nodes([1, 2, 3, 4, 5, 6])
    applyChain.mockResolvedValue({ movedTo: 'n6' })
    const { db, updates } = fakeDb('deep_review')
    const r = await autoApplyLineageFix(db, 'b1', chainOf(6))
    expect(r.tooFew).toBe(true)
    expect(updates[0]).toMatchObject({ eligibility_status: 'rejected' })
  })

  it('נדחתה במפורש על ידי המשרד: התיקון לא מחזיר אותה להמתנה', async () => {
    tree = nodes([1, 2, 3, 4, 5, 6, 7])
    applyChain.mockResolvedValue({ movedTo: 'n7' })
    const { db, updates } = fakeDb('rejected', 'סיבת המשרד')
    await autoApplyLineageFix(db, 'b1', chainOf(7))
    expect(updates).toEqual([])
  })
})
