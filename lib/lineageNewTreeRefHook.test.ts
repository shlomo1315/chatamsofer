import { beforeEach, describe, expect, it, vi } from 'vitest'

// העץ החדש: אישור מכניס לקובץ המאושר ומשחרר מבדיקה מעמיקה; ביטול מוריד מהקובץ
// את מה שהאצווה הכניסה; דחייה שולחת מייל למשפחות שנדחו.
const s = vi.hoisted(() => ({
  nodes: [] as Record<string, unknown>[],
  run: null as unknown,
  addRef: vi.fn(),
  removeRef: vi.fn(),
  release: vi.fn(),
  notice: vi.fn(),
  log: vi.fn<(db: unknown, e: Record<string, unknown>) => Promise<void>>(async () => {}),
  logRow: null as unknown,
  regs: [] as { id: string; lineage_node_id: string; eligibility_status: string }[],
}))

function chain(result: unknown) {
  const q: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'in', 'neq', 'order', 'limit', 'update', 'is']) q[m] = () => q
  q.maybeSingle = async () => result
  q.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res)
  return q
}
const db = {
  from: (t: string) => {
    if (t === 'activity_log') return chain({ data: s.logRow, error: null })
    if (t === 'beneficiaries') return chain({ data: s.regs, error: null })
    if (t === 'lineage_nodes') return chain({ data: [{ id: 'a' }], error: null })
    return chain({ data: null, error: null })
  },
}

vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => ({ userId: 'u1', role: 'admin' }),
  forbidden: () => new Response('{}', { status: 403 }),
  getServiceClient: () => db,
}))
vi.mock('@/lib/fetchAllRows', () => ({ fetchAllRows: async () => ({ rows: s.nodes, error: null }) }))
vi.mock('@/lib/lineageSync', () => ({ invalidateLineageCache: vi.fn() }))
vi.mock('@/lib/activityLog', () => ({ logActivity: s.log }))
vi.mock('@/lib/lineageStatusGuard', () => ({ guardDowngrade: async () => [], protectedMessage: () => '' }))
vi.mock('@/lib/lineageSmartApproveRun', () => ({
  runSmartApproval: async () => s.run, undoSmartMerges: async () => 0,
  loadSmartInputs: async () => ({ nodes: s.nodes, notDup: new Set(), error: null }),
}))
vi.mock('@/lib/lineageApprovedRefInsert', () => ({
  addApprovedChainToRef: s.addRef, removeRefKeys: s.removeRef, bumpApprovedTreeCache: vi.fn(),
  REF_MIN_GENERATION: 2, REF_MAX_GENERATION: 5,
}))
// 🔴 (13.12) כל פעולה מסתיימת בסנכרון האחיד (lib/lineageAfterChange).
vi.mock('@/lib/lineageAfterChange', () => ({
  afterLineageChange: async (...a: unknown[]) => { s.release(...a); return { released: 0, reasonsUpdated: 0, refFollowed: 0, chainsResynced: 0 } },
  afterLineageChangeInBackground: s.release,
  snapshotRef: async () => null,
}))
vi.mock('@/lib/lineageRejectNotice', () => ({ sendLineageRejectedNoticesInBackground: s.notice }))

import { POST } from '@/app/api/admin/lineage/new-tree/route'
import { batchNote } from './lineageNewTree'

const post = (body: unknown) => POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) }) as never)
const node = (id: string, generation: number, parent_id: string | null, extra: Record<string, unknown> = {}) =>
  ({ id, name: `שם ${id}`, generation, parent_id, status: 'verified', relation: 'בן', ...extra })

beforeEach(() => {
  vi.clearAllMocks()
  s.nodes = [node('r', 1, null), node('s', 2, 'r'), node('a', 3, 's', { status: 'pending' })]
  s.run = { ok: true, batchId: 'B1', plan: { selfId: 'a', rejected: [] }, approved: ['a'], merged: 0, movedFamilies: 0 }
  s.addRef.mockResolvedValue({ approved: [{ id: 'a', key: 'tree:a' }], skipped: [] })
  s.removeRef.mockResolvedValue({ removed: ['tree:a'], kept: [] })
  s.logRow = null
  s.regs = []
})

describe('עץ חדש: אישור → קובץ מאושר', () => {
  it('מכניס את השרשרת לקובץ, רושם את המפתחות ביומן ומשחרר מבדיקה מעמיקה', async () => {
    const r = await post({ action: 'approve', nodeId: 'a' })
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ ok: true, refAdded: 1 })
    expect(s.addRef).toHaveBeenCalledWith(db, 'a')
    const approvedLog = s.log.mock.calls.find(c => c[1].action === 'lineage_chain_approved')![1]
    expect(approvedLog.details).toMatchObject({ batchId: 'B1', refAdded: ['tree:a'] })
    expect(s.release).toHaveBeenCalledWith(db, expect.objectContaining({ source: 'approve:new-tree', batchId: 'B1' }))
  })

  it('כשל בהכנסה לקובץ לא מפיל את האישור', async () => {
    s.addRef.mockRejectedValue(new Error('boom'))
    const r = await post({ action: 'approve', nodeId: 'a' })
    expect(r.status).toBe(200)
    const approvedLog = s.log.mock.calls.find(c => c[1].action === 'lineage_chain_approved')![1]
    expect(approvedLog.details).toMatchObject({ refAdded: [], refError: 'boom' })
  })

  it('ביטול אצווה מוריד מהקובץ בדיוק את המפתחות שהיא הכניסה', async () => {
    s.nodes = [node('r', 1, null), node('s', 2, 'r'),
      node('a', 3, 's', { approval_note: batchNote('B1', 'a'), approved_at: new Date().toISOString() })]
    s.logRow = { details: { batchId: 'B1', refAdded: ['tree:a'] } }
    const r = await post({ action: 'undo', batchId: 'B1' })
    expect(r.status).toBe(200)
    expect(s.removeRef).toHaveBeenCalledWith(db, ['tree:a'])
    expect(s.release).toHaveBeenCalledWith(db, expect.objectContaining({ source: 'new_tree_undo' }))
  })
})

describe('עץ חדש: דחייה → מייל למשפחות', () => {
  it('שולח ברקע למי שנדחה עכשיו, עם הסיבה', async () => {
    s.nodes = [node('r', 1, null), node('s', 2, 'r'), node('a', 3, 's', { status: 'pending' })]
    s.regs = [
      { id: 'b1', lineage_node_id: 'a', eligibility_status: 'pending' },
      { id: 'b2', lineage_node_id: 'a', eligibility_status: 'rejected' },
    ]
    const r = await post({ action: 'reject', nodeId: 'a', reason: 'לא קיים' })
    expect(r.status).toBe(200)
    expect(s.notice).toHaveBeenCalledWith(db, ['b1'], 'לא קיים', expect.objectContaining({ source: 'new_tree_reject' }))
  })
})
