import { describe, it, expect, vi } from 'vitest'
import { buildApprovedRefTree } from './lineageApprovedRef'
import { FIX_MISMATCH_PREFIX, FIX_PENDING_PREFIX, isAutoDeepReason } from './earlyLineageGate'

// שחרור אוטומטי מבדיקה מעמיקה (30.11): תקין משתחרר, לא תקין נשאר, סיבה ידנית לא נוגעים,
// וסיבות מסלול הקישור נחשבות סיבות מערכת (עד אז דילגו עליהן כ"ידניות").

const REF = [
  { key: 'r1', name: 'חתם סופר', generation: 1, parent_key: null },
  { key: 'r2', name: 'שמעון', generation: 2, parent_key: 'r1' },
  { key: 'r3', name: 'יוסף', generation: 3, parent_key: 'r2' },
  { key: 'r4', name: 'משה', generation: 4, parent_key: 'r3' },
  { key: 'r5', name: 'אביגדור', generation: 5, parent_key: 'r4' },
]
const NODES = [
  { id: 'n1', name: 'מרן החתם סופר זי"ע', parent_id: null, generation: 1 },
  { id: 'n2', name: 'שמעון', parent_id: 'n1', generation: 2 },
  { id: 'n3', name: 'יוסף', parent_id: 'n2', generation: 3 },
  { id: 'n4', name: 'משה', parent_id: 'n3', generation: 4 },
  { id: 'n5', name: 'אביגדור', parent_id: 'n4', generation: 5 },
  { id: 'x4', name: 'בנימין', parent_id: 'n3', generation: 4 },
  { id: 'y5', name: 'אביגדור', parent_id: 'x4', generation: 5 },
]
const chain7 = [{ generation: 7, name: 'נרשם' }]
const ben = (id: string, node: string, reason: string | null, chain: unknown = chain7) => ({
  id, id_number: null, full_name: 'פרטי', family_name: id, eligibility_status: 'deep_review',
  deep_review_reason: reason, lineage_node_id: node, lineage_chain: chain, lineage_manual: null,
})

vi.mock('./earlyLineageGate', async (orig) => ({
  ...(await orig<typeof import('./earlyLineageGate')>()),
  loadApprovedRefStrict: async () => buildApprovedRefTree(REF),
}))
vi.mock('./activityLog', () => ({ logActivity: vi.fn(async () => {}) }))

function fakeDb(bens: ReturnType<typeof ben>[]) {
  const updates: { id: string; patch: Record<string, unknown> }[] = []
  const db = {
    from(table: string) {
      if (table === 'lineage_nodes') return { select: () => ({ range: async () => ({ data: NODES, error: null }) }) }
      return {
        select: () => ({ eq: () => ({ order: () => ({ range: async (f: number) => ({ data: f === 0 ? bens : [], error: null }) }) }) }),
        update: (patch: Record<string, unknown>) => ({ eq: (_c: string, id: string) => ({ eq: async () => { updates.push({ id, patch }); return { error: null } } }) }),
      }
    },
  }
  return { db: db as never, updates }
}

describe('isAutoDeepReason — מסלול הקישור', () => {
  it('סיבות התיקון מהקישור הן סיבות מערכת', () => {
    expect(isAutoDeepReason(`${FIX_MISMATCH_PREFIX}: דור 4 (בנימין)`)).toBe(true)
    expect(isAutoDeepReason(FIX_PENDING_PREFIX)).toBe(true)
  })
})

describe('autoReleaseDeepReview', () => {
  it('משחרר תקינה (גם עם סיבת קישור), משאיר לא תקינה, ולא נוגע בסיבה ידנית', async () => {
    const { autoReleaseDeepReview } = await import('./deepReviewAutoRelease')
    const { db, updates } = fakeDb([
      ben('ok-link', 'n5', `${FIX_MISMATCH_PREFIX}: דור 4`),
      ben('ok-gate', 'n5', 'דילוג דורות'),
      ben('bad', 'y5', 'דילוג דורות'),
      ben('manual', 'n5', 'לבדוק מול הרב'),
      ben('short', 'n5', 'דילוג דורות', [{ generation: 5, name: 'נרשם' }]),
    ])
    const r = await autoReleaseDeepReview(db, { userId: 'u1', source: 'test' })
    expect(r).toEqual({ released: 2, failed: 0, reasonsUpdated: 0 })
    expect(updates.map(u => u.id).sort()).toEqual(['ok-gate', 'ok-link'])
    expect(updates[0].patch).toMatchObject({ eligibility_status: 'pending', deep_review_reason: null })
  })

  it('(13.12) refreshReasons: הסיבה של מי שנשאר מתעדכנת, וסיבה ידנית לא נוגעים', async () => {
    const { autoReleaseDeepReview } = await import('./deepReviewAutoRelease')
    const { db, updates } = fakeDb([
      ben('bad', 'y5', 'סיבה ישנה של המערכת: דילוג דורות'),
      ben('manual', 'n5', 'לבדוק מול הרב'),
    ])
    const r = await autoReleaseDeepReview(db, { userId: 'u1', source: 'test', refreshReasons: true })
    expect(r.released).toBe(0)
    expect(updates.some(u => u.id === 'manual')).toBe(false)
    expect(updates.every(u => !('eligibility_status' in u.patch))).toBe(true)
  })
})
