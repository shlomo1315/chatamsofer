import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// 🔴 15.12: שני צמתים כפולים בדור 6 לאותו אדם. התיקון של
// המשפחה (שמות נשים בדורות 6–8) נעצר ב"יש להכריע ידנית בעץ". כשאחד הכפולים הוא
// הצומת שהמשפחה כבר מחוברת אליו — זה הצומת שלה, בלי ניחוש.
type N = { id: string; parent_id: string | null; generation: number; name: string; relation: string | null; status: string }
let tree: N[] = []
vi.mock('@/lib/fetchAllRows', () => ({ fetchAllRows: async () => ({ rows: tree }) }))
vi.mock('@/lib/lineageSync', () => ({
  NODE_SELECT: '*', invalidateLineageCache: () => {}, resyncSubtree: async () => {},
  pathToRoot: (map: Map<string, N>, id: string) => { const out: N[] = []; let c = map.get(id); while (c) { out.unshift(c); c = c.parent_id ? map.get(c.parent_id) : undefined } return out },
  chainFromPath: (p: N[]) => p.map(n => ({ generation: n.generation, name: n.name })),
}))
vi.mock('@/lib/apiAuth', () => ({ requirePermission: async () => null, forbidden: () => null }))
vi.mock('@/lib/deepReviewAutoRelease', () => ({ autoReleaseDeepReview: async () => {} }))
vi.mock('@/lib/activityLog', () => ({ logActivity: async () => {} }))

import { applyChain } from '@/app/api/admin/lineage/requests/route'

const node = (id: string, parent: string | null, generation: number, name: string): N => ({ id, parent_id: parent, generation, name, relation: 'son', status: 'pending' })

function fakeDb(benNode: string | null) {
  const updates: { table: string; row: Record<string, unknown> }[] = []
  const inserts: Record<string, unknown>[] = []
  const db = {
    from(table: string) {
      return {
        select: () => ({ eq: (_c: string, id: string) => ({
          maybeSingle: async () => ({ data: table === 'beneficiaries' ? { lineage_node_id: benNode } : (tree.find(n => n.id === id) ?? null) }),
        }) }),
        update: (row: Record<string, unknown>) => ({ eq: async () => { updates.push({ table, row }); return { error: null } } }),
        insert: (row: Record<string, unknown>) => { inserts.push(row); return { select: () => ({ single: async () => ({ data: { id: `new${inserts.length}` }, error: null }) }) } },
      }
    },
  }
  return { db: db as unknown as SupabaseClient, updates, inserts }
}

const BASE = [
  node('r', null, 1, 'מרן החתם סופר'), node('g2', 'r', 2, 'רבי א'), node('g3', 'g2', 3, 'רבי ב'), node('g4', 'g3', 4, 'רבי ג'), node('g5', 'g4', 5, 'רבי משה כהן'),
  // שני כפולים בדור 6
  node('dupA', 'g5', 6, 'רבי יעקב ומרת לאה סופר כהן'), node('dupB', 'g5', 6, 'רבי יעקב כהן'),
  node('g7', 'dupB', 7, 'רבי דוד לוי'),
]
const CHAIN = [
  { generation: 1, name: 'רבינו החתם סופר', relation: null },
  { generation: 2, name: 'רבי א', relation: 'son' }, { generation: 3, name: 'רבי ב', relation: 'son' },
  { generation: 4, name: 'רבי ג', relation: 'son' }, { generation: 5, name: 'רבי משה כהן', relation: 'son' },
  { generation: 6, name: 'רבי יעקב ומרת לאה כהן', relation: 'son' },
  { generation: 7, name: 'רבי דוד ומרת חנה לוי', relation: 'son_in_law' },
]

describe('applyChain — צמתים כפולים', () => {
  it('אחד הכפולים על המסלול של המשפחה — נבחר הוא, בלי עצירה ובלי צומת חדש', async () => {
    tree = BASE.map(n => ({ ...n }))
    const { db, inserts } = fakeDb('g7')
    const res = await applyChain(db, 'b1', CHAIN)
    expect(res.movedTo).toBe('g7')
    expect(inserts).toHaveLength(0)
  })

  it('אף אחד מהכפולים אינו של המשפחה — עדיין עוצר (לא מנחשים)', async () => {
    tree = BASE.map(n => ({ ...n }))
    const { db } = fakeDb(null)
    await expect(applyChain(db, 'b1', CHAIN)).rejects.toThrow('יש להכריע ידנית בעץ')
  })
})
