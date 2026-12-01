import { describe, it, expect, vi, beforeEach } from 'vitest'

// בדיקה: בחירת דור ואישור שומרות את הצומת בדיוק בדור שנבחר.
const NODES = [
  { id: 'n1', name: 'חתם סופר', parent_id: null, generation: 1, relation: null, status: 'verified' },
  { id: 'n2', name: 'שמעון', parent_id: 'n1', generation: 2, relation: null, status: 'verified' },
  { id: 'n3', name: 'יוסף', parent_id: 'n2', generation: 3, relation: null, status: 'verified' },
  { id: 'n4', name: 'משה', parent_id: 'n3', generation: 4, relation: null, status: 'verified' },
  { id: 'm4', name: 'משה', parent_id: 'n3', generation: 4, relation: null, status: 'pending' },
]
const CHAIN = [
  { generation: 1, name: 'חתם סופר', relation: null },
  { generation: 2, name: 'שמעון', relation: null },
  { generation: 3, name: 'יוסף', relation: null },
  { generation: 4, name: 'משה', relation: null },
]

let updated: Record<string, unknown> | null = null

const db = {
  from(table: string) {
    const q: Record<string, unknown> = {
      select: () => q,
      range: () => Promise.resolve({ data: table === 'lineage_nodes' ? NODES : [], error: null }),
      eq: () => q,
      maybeSingle: () => Promise.resolve({ data: { lineage_chain: CHAIN, eligibility_status: 'pending' }, error: null }),
      insert: () => Promise.resolve({ error: null }),
      update: (u: Record<string, unknown>) => { updated = u; return q },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(res),
    }
    return q
  },
}

vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => ({ userId: 'u1' }),
  forbidden: () => new Response(null, { status: 403 }),
  getServiceClient: () => db,
}))
vi.mock('@/lib/lineageAssignBelow', () => ({ attachGenerationsBelow: vi.fn() }))
vi.mock('@/lib/lineageSync', () => ({ invalidateLineageCache: vi.fn() }))
vi.mock('@/lib/lineageInquiry', () => ({ autoSendLineageFixLink: vi.fn() }))

import { POST } from '@/app/api/admin/lineage/assign/route'

const call = (body: unknown) =>
  POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) }) as never)

describe('שיוך צומת לדור שנבחר', () => {
  beforeEach(() => { updated = null })

  it('צומת מהדור שנבחר נכנס בדיוק לדור הזה ושומר את הצומת כעלה', async () => {
    const res = await call({ beneficiaryId: 'b1', nodeId: 'm4', atGeneration: 4 })
    expect(res.status).toBe(200)
    const chain = (updated as { lineage_chain: { generation: number; name: string }[] }).lineage_chain
    expect(chain.map(c => c.generation)).toEqual([1, 2, 3, 4])
    expect(chain[3].name).toBe('משה')
    expect((updated as { lineage_node_id: string }).lineage_node_id).toBe('m4')
  })

  it('צומת מדור אחר מדור שנבחר נדחה ולא נשמר', async () => {
    const res = await call({ beneficiaryId: 'b1', nodeId: 'n3', atGeneration: 4 })
    expect(res.status).toBe(400)
    expect(updated).toBeNull()
  })
})
