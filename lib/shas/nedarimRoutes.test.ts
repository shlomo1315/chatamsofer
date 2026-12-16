import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// המסד מדומה ברמת lib/shas/data — הבדיקה כאן היא של שכבת ה-API לנדרים: קודים, סטטוסים וחסימות.
const state = {
  settings: { open: true, testers: [] as string[] },
  learner: null as null | Record<string, unknown>,
  take: null as unknown,
  cancelled: true,
}
vi.mock('@/lib/apiAuth', () => ({ getServiceClient: () => ({}) }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: () => true, clientIpOrNull: () => '1.1.1.1' }))
vi.mock('@/lib/shas/data', async (orig) => {
  const real = await orig<typeof import('./data')>()
  return {
    ...real,
    getShasSettings: async () => state.settings,
    findLearner: async () => state.learner,
    ensureCycle: async () => ({ id: 'c1', hebrew_year: 5788, label: 'תשפ״ח', yahrzeit_date: '2027-10-26', current_round: 1 }),
    learnerCommitments: async () => [{ id: 'x1', tractate: 'berachot', from_daf: 2, to_daf: 64 }],
    takeRange: async () => state.take,
    cancelCommitment: async () => state.cancelled,
    registerLearner: async (_db: unknown, input: { fullName: string }) => ({ ok: true, existing: false, learner: { full_name: input.fullName, city: 'בני ברק' } }),
    activeCommitments: async () => ({ rows: [{ tractate: 'berachot', from_daf: 2, to_daf: 10 }], error: null }),
  }
})

const ID = '000000018'
const req = (path: string, body?: Record<string, unknown>) => new NextRequest(`https://x.test/api/nedarim-form/shas/${path}`, body
  ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: 'https://matara.pro' } }
  : { headers: { origin: 'https://matara.pro' } })

beforeEach(() => {
  state.settings = { open: true, testers: [] }
  state.learner = { id: 'L1', id_number: ID, full_name: 'משה כהן', phone: '0501234567', city: 'בני ברק' }
  state.take = null
  state.cancelled = true
})

describe('נדרים — חלוקת הש"ס', () => {
  it('catalog: 6 סדרים, 2,711 דפים, ומה פנוי', async () => {
    const { GET } = await import('@/app/api/nedarim-form/shas/catalog/route')
    const res = await GET(req('catalog'))
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(res.headers.get('access-control-allow-origin')).toBe('https://matara.pro')
    expect(j.sedarim).toHaveLength(6)
    expect(j.totals).toEqual({ dafim: 2711, taken: 9, free: 2702 })
    expect(j.sedarim[0].tractates[0]).toMatchObject({ key: 'berachot', firstDaf: 2, lastDaf: 64, taken: 9, free: [{ fromDaf: 11, toDaf: 64 }] })
  })

  it('lookup: רשום — שם והתחייבויות', async () => {
    const { GET } = await import('@/app/api/nedarim-form/shas/lookup/route')
    const j = await (await GET(req(`lookup?id_number=${ID}`))).json()
    expect(j).toMatchObject({ ok: true, found: true, learner: { fullName: 'משה כהן' } })
    expect(j.commitments[0]).toMatchObject({ tractateName: 'ברכות', wholeTractate: true, label: 'ברכות (כל המסכת)' })
  })

  it('lookup: ת"ז שגויה → 400 invalid_id', async () => {
    const { GET } = await import('@/app/api/nedarim-form/shas/lookup/route')
    const res = await GET(req('lookup?id_number=123456789'))
    expect(res.status).toBe(400)
    expect((await res.json()).code).toBe('invalid_id')
  })

  it('🔴 סגור לציבור: ת"ז שאינה בבודקים → 403 closed; בודק עובר', async () => {
    state.settings = { open: false, testers: [] }
    const { GET } = await import('@/app/api/nedarim-form/shas/lookup/route')
    const res = await GET(req(`lookup?id_number=${ID}`))
    expect(res.status).toBe(403)
    expect((await res.json()).code).toBe('closed')
    state.settings = { open: false, testers: [ID] }
    expect((await GET(req(`lookup?id_number=${ID}`))).status).toBe(200)
  })

  it('register: חסר טלפון → 400; תקין → 201', async () => {
    state.learner = null
    const { POST } = await import('@/app/api/nedarim-form/shas/register/route')
    expect((await POST(req('register', { id_number: ID, first_name: 'משה', family_name: 'כהן', city: 'בני ברק' }))).status).toBe(400)
    const res = await POST(req('register', { id_number: ID, first_name: 'משה', family_name: 'כהן', phone: '050-1234567', city: 'בני ברק' }))
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ ok: true, existing: false, learner: { fullName: 'משה כהן' } })
  })

  it('commit: לא רשום → 404; תפוס → 409 עם הפנויים; לא תקין → 400', async () => {
    const { POST } = await import('@/app/api/nedarim-form/shas/commit/route')
    state.learner = null
    expect((await POST(req('commit', { id_number: ID, tractate: 'berachot' }))).status).toBe(404)
    state.learner = { id: 'L1', phone: '0501234567' }
    state.take = { ok: false, reason: 'taken', error: 'תפוס', free: [{ from: 11, to: 64 }] }
    const taken = await POST(req('commit', { id_number: ID, tractate: 'berachot', from_daf: 5, to_daf: 12 }))
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ code: 'taken', free: [{ fromDaf: 11, toDaf: 64 }] })
    state.take = { ok: false, reason: 'invalid', error: 'במסכת ברכות יש דפים 2 עד 64 בלבד' }
    expect((await POST(req('commit', { id_number: ID, tractate: 'berachot', from_daf: 70 }))).status).toBe(400)
  })

  it('commit: הצלחה → 201 עם ההתחייבות', async () => {
    const { POST } = await import('@/app/api/nedarim-form/shas/commit/route')
    state.take = { ok: true, existing: false, commitment: { id: 'n1', tractate: 'shabbat', from_daf: 10, to_daf: 20 } }
    const res = await POST(req('commit', { id_number: ID, tractate: 'shabbat', from_daf: 10, to_daf: 20 }))
    expect(res.status).toBe(201)
    expect((await res.json()).commitment).toMatchObject({ id: 'n1', tractateName: 'שבת', fromDaf: 10, toDaf: 20, label: 'שבת י׳–כ׳' })
  })

  it('cancel: רק עם הטלפון הרשום', async () => {
    const { POST } = await import('@/app/api/nedarim-form/shas/cancel/route')
    const cid = '11111111-2222-3333-4444-555555555555'
    const bad = await POST(req('cancel', { id_number: ID, commitment_id: cid, phone: '0529999999' }))
    expect(bad.status).toBe(403)
    expect((await bad.json()).code).toBe('phone_mismatch')
    expect((await POST(req('cancel', { id_number: ID, commitment_id: cid, phone: '050-123-4567' }))).status).toBe(200)
  })
})
