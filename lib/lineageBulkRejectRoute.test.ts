import { beforeEach, describe, expect, it, vi } from 'vitest'

// מחליפים את המסד בפונקציה (rpc) שרושמת מה נשלח, ובודקים את שכבת ה-API: הרשאה, אימות קלט וטיפול בשגיאות.
const state = vi.hoisted(() => ({
  allowed: true,
  calls: [] as { fn: string; args: Record<string, unknown> }[],
  result: { data: null as unknown, error: null as { message: string } | null },
}))

vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => (state.allowed ? { userId: 'u1', role: 'admin' } : null),
  forbidden: () => new Response(JSON.stringify({ error: 'אין הרשאה' }), { status: 403 }),
  getServiceClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => { state.calls.push({ fn, args }); return state.result },
  }),
}))
vi.mock('@/lib/lineageSync', () => ({ invalidateLineageCache: vi.fn() }))
vi.mock('@/lib/activityLog', () => ({ logActivity: vi.fn(async () => {}) }))

import { POST } from '@/app/api/admin/lineage/new-tree/route'

const U1 = '00000000-0000-4000-8000-000000000001'
const U2 = '00000000-0000-4000-8000-000000000002'
const post = (body: unknown) => POST(new Request('http://x/api', { method: 'POST', body: JSON.stringify(body) }) as never)

beforeEach(() => { state.allowed = true; state.calls = []; state.result = { data: null, error: null } })

describe('דחייה מרוכזת: API', () => {
  it('בלי הרשאה אין גישה ולא נקרא המסד', async () => {
    state.allowed = false
    const r = await post({ action: 'bulk-reject', rootIds: [U1], reason: 'x' })
    expect(r.status).toBe(403)
    expect(state.calls).toHaveLength(0)
  })

  it('דוחה מזהים לא תקינים ורשימה ריקה לפני שנוגעים במסד', async () => {
    expect((await post({ action: 'bulk-reject', rootIds: [], reason: 'x' })).status).toBe(400)
    expect((await post({ action: 'bulk-preview', rootIds: ['abc'] })).status).toBe(400)
    expect(state.calls).toHaveLength(0)
  })

  it('חובה סיבה, ובלי סיבה לא נשלחת דחייה', async () => {
    const r = await post({ action: 'bulk-reject', rootIds: [U1], reason: '   ' })
    expect(r.status).toBe(400)
    expect(state.calls).toHaveLength(0)
  })

  it('תצוגה מקדימה קוראת לפונקציית התצוגה בלבד, בלי לשנות', async () => {
    state.result = { data: { families: 2, nodes: 5, levels: 3, registrants: 3, registrantsByIdNumber: 1 }, error: null }
    const r = await post({ action: 'bulk-preview', rootIds: [U1, U2, U1] })
    expect(await r.json()).toMatchObject({ ok: true, preview: { families: 2, nodes: 5 } })
    expect(state.calls).toEqual([{ fn: 'lineage_reject_preview', args: { p_roots: [U1, U2] } }])
  })

  it('דחייה: קריאה אחת אטומית עם הסיבה והמשתמש', async () => {
    state.result = { data: { batchId: 'b1', families: 2, nodes: 5, registrants: 3 }, error: null }
    const r = await post({ action: 'bulk-reject', rootIds: [U1, U2], reason: ' לא   מתאים ' })
    expect(await r.json()).toMatchObject({ ok: true, batchId: 'b1', nodes: 5, registrants: 3 })
    expect(state.calls).toEqual([{ fn: 'lineage_reject_bulk', args: { p_roots: [U1, U2], p_reason: 'לא מתאים', p_user: 'u1' } }])
  })

  it('כשכולם כבר נדחו מחזיר 409 ולא רושם אצווה', async () => {
    state.result = { data: { batchId: null, families: 0, nodes: 0, registrants: 0 }, error: null }
    expect((await post({ action: 'bulk-reject', rootIds: [U1], reason: 'x' })).status).toBe(409)
  })

  it('כשל במסד: הודעה ברורה בלי לחשוף שגיאת מסד', async () => {
    state.result = { data: null, error: { message: 'deadlock detected' } }
    const r = await post({ action: 'bulk-reject', rootIds: [U1], reason: 'x' })
    expect(r.status).toBe(500)
    expect(JSON.stringify(await r.json())).not.toContain('deadlock')
  })

  it('ביטול: קורא לפונקציית הביטול, וממפה שגיאות מוכרות', async () => {
    state.result = { data: { nodes: 5, registrants: 3 }, error: null }
    const ok = await post({ action: 'bulk-undo', batchId: U1 })
    expect(await ok.json()).toMatchObject({ ok: true, nodes: 5, registrants: 3 })
    expect(state.calls[0]).toEqual({ fn: 'lineage_reject_undo', args: { p_batch: U1, p_user: 'u1' } })

    state.result = { data: null, error: { message: 'ALREADY_UNDONE' } }
    expect((await post({ action: 'bulk-undo', batchId: U1 })).status).toBe(409)
    state.result = { data: null, error: { message: 'ANCESTOR_REJECTED' } }
    expect((await post({ action: 'bulk-undo', batchId: U1 })).status).toBe(409)
    expect((await post({ action: 'bulk-undo' })).status).toBe(400)
  })
})
