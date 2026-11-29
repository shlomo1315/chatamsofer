import { describe, it, expect } from 'vitest'
import { syncPathRelations } from './lineageChainSave'

// מסד מדומה: רושם עדכוני lineage_nodes
function fakeAdmin() {
  const updates: { id: string; patch: Record<string, unknown> }[] = []
  const admin = {
    from: () => ({
      update: (patch: Record<string, unknown>) => ({
        eq: async (_col: string, id: string) => { updates.push({ id, patch }); return { error: null } },
      }),
    }),
  }
  return { admin: admin as never, updates }
}

const chain = [
  { generation: 1, name: 'החתם סופר', relation: null },
  { generation: 2, name: 'רבי אברהם יעקב', relation: 'son_in_law' as const },
  { generation: 3, name: 'רבי יוסף', relation: 'son' as const },
]

describe('syncPathRelations: תואר בן/חתן בדור קיים', () => {
  it('fill: תואר חסר בצומת נכתב, גם כשהשם זהה', async () => {
    const { admin, updates } = fakeAdmin()
    const path = [
      { id: 'a', name: 'החתם סופר', relation: null },
      { id: 'b', name: 'רבי אברהם יעקב', relation: null },
      { id: 'c', name: 'רבי יוסף', relation: 'son' },
    ]
    const r = await syncPathRelations(admin, path, chain, 'fill')
    expect(updates).toEqual([{ id: 'b', patch: { relation: 'son_in_law' } }])
    expect(r.updated).toBe(true)
    expect(r.conflicts).toEqual([])
  })

  it('fill: תואר סותר בצומת משותף לא נדרס ומדווח כסתירה', async () => {
    const { admin, updates } = fakeAdmin()
    const path = [
      { id: 'a', name: 'החתם סופר', relation: null },
      { id: 'b', name: 'רבי אברהם יעקב', relation: 'son' },
      { id: 'c', name: 'רבי יוסף', relation: 'son' },
    ]
    const r = await syncPathRelations(admin, path, chain, 'fill')
    expect(updates).toEqual([])
    expect(r.updated).toBe(false)
    expect(r.conflicts).toEqual([{ generation: 2, name: 'רבי אברהם יעקב', relation: 'son_in_law', current: 'son' }])
  })

  it('fill: הצומת האחרון (של המשפחה עצמה) כן מתעדכן גם כשסותר', async () => {
    const { admin, updates } = fakeAdmin()
    const path = [
      { id: 'a', name: 'החתם סופר', relation: null },
      { id: 'b', name: 'רבי אברהם יעקב', relation: 'son_in_law' },
      { id: 'c', name: 'רבי יוסף', relation: 'son_in_law' },
    ]
    await syncPathRelations(admin, path, chain, 'fill')
    expect(updates).toEqual([{ id: 'c', patch: { relation: 'son' } }])
  })

  it('all: דורס כל דור; none: לא נוגע בכלום', async () => {
    const a = fakeAdmin()
    const mk = () => [
      { id: 'a', name: 'x', relation: null },
      { id: 'b', name: 'y', relation: 'son' },
      { id: 'c', name: 'z', relation: 'son_in_law' },
    ]
    await syncPathRelations(a.admin, mk(), chain, 'all')
    expect(a.updates.map(u => u.id)).toEqual(['b', 'c'])
    const n = fakeAdmin()
    await syncPathRelations(n.admin, mk(), chain, 'none')
    expect(n.updates).toEqual([])
  })
})
