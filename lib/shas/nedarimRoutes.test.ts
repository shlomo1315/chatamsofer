import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

// נדרים — חלוקת הש"ס, גרסה 2 (20.12): בלי קוד אימות. כניסה = ת"ז + הטלפון הרשום → session.
// המסד מדומה ברמת lib/shas/data ו-lib/shas/events; הבדיקה כאן היא של שכבת ה-API: קודים, סטטוסים וחסימות.
process.env.SHAS_NEDARIM_SESSION_SECRET = 'test-secret'

const state = {
  settings: { open: true, testers: [] as string[] },
  learner: null as null | Record<string, unknown>,
  take: null as unknown,
  cancelled: true,
  failed: 0,
  registerExisting: false,
  events: [] as { kind: string; details?: Record<string, unknown> }[],
  cancelArgs: null as null | Record<string, unknown>,
}
// db מדומה ל-sessionGate: from('shas_learners').select().eq().maybeSingle()
const fakeDb = {
  from: () => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: state.learner }) }
    return q
  },
}
vi.mock('@/lib/apiAuth', () => ({ getServiceClient: () => fakeDb }))
vi.mock('@/lib/rateLimit', () => ({ rateLimit: () => true, clientIpOrNull: () => '1.1.1.1' }))
vi.mock('@/lib/shas/events', () => ({
  logShasEvent: async (_db: unknown, ev: { kind: string; details?: Record<string, unknown> }) => { state.events.push(ev) },
  failedLoginsSince: async () => state.failed,
}))
vi.mock('@/lib/shas/data', async (orig) => {
  const real = await orig<typeof import('./data')>()
  return {
    ...real,
    getShasSettings: async () => state.settings,
    findLearner: async () => state.learner,
    ensureCycle: async () => ({ id: 'c1', hebrew_year: 5788, label: 'תשפ״ח', yahrzeit_date: '2027-10-26', current_round: 1 }),
    learnerCommitments: async () => [{ id: 'x1', tractate: 'berachot', from_daf: 2, to_daf: 64 }],
    takeRange: async () => state.take,
    cancelCommitment: async (_db: unknown, args: Record<string, unknown>) => { state.cancelArgs = args; return state.cancelled },
    registerLearner: async (_db: unknown, input: { fullName: string; city: string }) => state.registerExisting
      ? { ok: true, existing: true, learner: { id: 'L1', id_number: ID, full_name: 'משה כהן', city: 'בני ברק' } }
      : { ok: true, existing: false, learner: { id: 'L2', id_number: ID, full_name: input.fullName, city: input.city } },
    activeCommitments: async () => ({ rows: [{ tractate: 'berachot', from_daf: 2, to_daf: 10 }], error: null }),
  }
})

vi.mock('@/lib/govData', () => ({ getCities: async () => ['בני ברק', 'כפר חבד', 'כפר חב"ד'] }))

const ID = '000000018'
const req = (path: string, body?: Record<string, unknown>) => new NextRequest(`https://x.test/api/nedarim-form/shas/${path}`, body
  ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', origin: 'https://matara.pro' } }
  : { headers: { origin: 'https://matara.pro' } })

async function login(): Promise<string> {
  const { POST } = await import('@/app/api/nedarim-form/shas/login/route')
  const j = await (await POST(req('login', { id_number: ID, phone: '050-123-4567' }))).json()
  return j.session as string
}

beforeEach(() => {
  state.settings = { open: true, testers: [] }
  state.learner = { id: 'L1', id_number: ID, full_name: 'משה כהן', phone: '0501234567', city: 'בני ברק' }
  state.take = null
  state.cancelled = true
  state.failed = 0
  state.registerExisting = false
  state.events = []
  state.cancelArgs = null
})

describe('נדרים — חלוקת הש"ס (גרסה 2)', () => {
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

  it('🔴 lookup: רק רשום/לא רשום ורמז לטלפון — בלי שם, עיר ולימודים', async () => {
    const { GET } = await import('@/app/api/nedarim-form/shas/lookup/route')
    const j = await (await GET(req(`lookup?id_number=${ID}`))).json()
    expect(j).toEqual({ ok: true, found: true, hasPhone: true, phoneHint: '05X-XXX-4567' })
    state.learner = null
    expect(await (await GET(req(`lookup?id_number=${ID}`))).json()).toEqual({ ok: true, found: false })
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

  it('login: טלפון נכון → session, שם ולימודים; נרשם ביומן', async () => {
    const { POST } = await import('@/app/api/nedarim-form/shas/login/route')
    const res = await POST(req('login', { id_number: ID, phone: '050-123-4567' }))
    const j = await res.json()
    expect(res.status).toBe(200)
    expect(typeof j.session).toBe('string')
    expect(j).toMatchObject({ learner: { fullName: 'משה כהן', city: 'בני ברק' } })
    expect(j.commitments[0]).toMatchObject({ tractateName: 'ברכות', label: 'ברכות (כל המסכת)' })
    expect(state.events).toEqual([expect.objectContaining({ kind: 'login', details: { ok: true } })])
  })

  it('🔴 login: טלפון שגוי ות"ז לא רשומה — אותה תשובה בדיוק', async () => {
    const { POST } = await import('@/app/api/nedarim-form/shas/login/route')
    const wrong = await POST(req('login', { id_number: ID, phone: '0529999999' }))
    expect(wrong.status).toBe(401)
    const a = await wrong.json()
    expect(a.code).toBe('login_failed')
    expect(a.session).toBeUndefined()
    expect(state.events).toEqual([expect.objectContaining({ kind: 'login', details: { ok: false } })])
    state.learner = null
    const unknown = await POST(req('login', { id_number: ID, phone: '0529999999' }))
    expect(unknown.status).toBe(401)
    expect(await unknown.json()).toEqual(a)
  })

  it('🔴 login: אחרי 5 כישלונות — נעילה (429), גם עם הטלפון הנכון', async () => {
    state.failed = 5
    const { POST } = await import('@/app/api/nedarim-form/shas/login/route')
    const res = await POST(req('login', { id_number: ID, phone: '0501234567' }))
    expect(res.status).toBe(429)
    expect((await res.json()).code).toBe('locked')
  })

  it('login: לומד בלי טלפון רשום → 409 no_phone', async () => {
    state.learner = { ...state.learner, phone: null }
    const { POST } = await import('@/app/api/nedarim-form/shas/login/route')
    const res = await POST(req('login', { id_number: ID, phone: '0501234567' }))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('no_phone')
  })

  it('🔴 register: שני הטלפונים חייבים להיות זהים', async () => {
    state.learner = null
    const { POST } = await import('@/app/api/nedarim-form/shas/register/route')
    const base = { id_number: ID, first_name: 'משה', family_name: 'כהן', city: 'בני ברק' }
    const mism = await POST(req('register', { ...base, phone: '0501234567', phone_confirm: '0501234568' }))
    expect(mism.status).toBe(400)
    expect((await mism.json()).code).toBe('phone_confirm_mismatch')
    expect((await POST(req('register', { ...base, phone: '0501234567' }))).status).toBe(400)
    const okRes = await POST(req('register', { ...base, phone: '050-1234567', phone_confirm: '0501234567' }))
    expect(okRes.status).toBe(201)
    const j = await okRes.json()
    expect(typeof j.session).toBe('string')
    expect(j).toMatchObject({ learner: { fullName: 'משה כהן' }, commitments: [] })
  })

  it('🔴 register: עיר רק מהרשימה, ונשמרת באיות שברשימה', async () => {
    state.learner = null
    const { POST } = await import('@/app/api/nedarim-form/shas/register/route')
    const base = { id_number: ID, first_name: 'משה', family_name: 'כהן', phone: '0501234567', phone_confirm: '0501234567' }
    const bad = await POST(req('register', { ...base, city: 'ב"ב' }))
    expect(bad.status).toBe(400)
    expect((await bad.json()).code).toBe('invalid_city')
    const good = await POST(req('register', { ...base, city: 'כפר חבד' }))
    expect((await good.json()).learner.city).toBe('כפר חב"ד')
    const { GET } = await import('@/app/api/nedarim-form/shas/cities/route')
    expect(await (await GET(req('cities'))).json()).toEqual({ ok: true, cities: ['בני ברק', 'כפר חב"ד'] })
  })

  it('🔴 register: ת"ז שכבר רשומה → 409 בלי שום פרט ובלי session', async () => {
    state.registerExisting = true
    const { POST } = await import('@/app/api/nedarim-form/shas/register/route')
    const res = await POST(req('register', { id_number: ID, first_name: 'א', family_name: 'ב', city: 'בני ברק', phone: '0501111111', phone_confirm: '0501111111' }))
    expect(res.status).toBe(409)
    const j = await res.json()
    expect(j.code).toBe('already_registered')
    expect(j.session).toBeUndefined()
    expect(JSON.stringify(j)).not.toContain('משה')
  })

  it('🔴 commit: בלי session → 401; session מזויף → 401; תקין → 201', async () => {
    const { POST } = await import('@/app/api/nedarim-form/shas/commit/route')
    const none = await POST(req('commit', { id_number: ID, tractate: 'berachot' }))
    expect(none.status).toBe(401)
    expect((await none.json()).code).toBe('session_required')
    const session = await login()
    const forged = session.slice(0, -2) + (session.endsWith('AA') ? 'BB' : 'AA')
    expect((await POST(req('commit', { session: forged, tractate: 'berachot' }))).status).toBe(401)
    state.take = { ok: true, existing: false, commitment: { id: 'n1', tractate: 'shabbat', from_daf: 10, to_daf: 20 } }
    const res = await POST(req('commit', { session, tractate: 'shabbat', from_daf: 10, to_daf: 20 }))
    expect(res.status).toBe(201)
    expect((await res.json()).commitment).toMatchObject({ id: 'n1', tractateName: 'שבת', fromDaf: 10, toDaf: 20, label: 'שבת י׳–כ׳' })
  })

  it('commit: תפוס → 409 עם הפנויים; לא תקין → 400', async () => {
    const session = await login()
    const { POST } = await import('@/app/api/nedarim-form/shas/commit/route')
    state.take = { ok: false, reason: 'taken', error: 'תפוס', free: [{ from: 11, to: 64 }] }
    const taken = await POST(req('commit', { session, tractate: 'berachot', from_daf: 5, to_daf: 12 }))
    expect(taken.status).toBe(409)
    expect(await taken.json()).toMatchObject({ code: 'taken', free: [{ fromDaf: 11, toDaf: 64 }] })
    state.take = { ok: false, reason: 'invalid', error: 'במסכת ברכות יש דפים 2 עד 64 בלבד' }
    expect((await POST(req('commit', { session, tractate: 'berachot', from_daf: 70 }))).status).toBe(400)
  })

  it('🔴 session של לומד אחר (הת"ז לא תואמת) → 401', async () => {
    const session = await login()
    state.learner = { ...state.learner, id_number: '000000026' }
    const { POST } = await import('@/app/api/nedarim-form/shas/commit/route')
    expect((await POST(req('commit', { session, tractate: 'berachot' }))).status).toBe(401)
  })

  it('cancel: עם session — רק של הלומד המחובר, נרשם כנדרים', async () => {
    const session = await login()
    const { POST } = await import('@/app/api/nedarim-form/shas/cancel/route')
    const cid = '11111111-2222-3333-4444-555555555555'
    expect((await POST(req('cancel', { commitment_id: cid }))).status).toBe(401)
    expect((await POST(req('cancel', { session, commitment_id: cid }))).status).toBe(200)
    expect(state.cancelArgs).toMatchObject({ id: cid, learnerId: 'L1', source: 'nedarim' })
    state.cancelled = false
    expect((await POST(req('cancel', { session, commitment_id: cid }))).status).toBe(404)
  })

  it('me: הלימודים העדכניים עם session', async () => {
    const session = await login()
    const { GET } = await import('@/app/api/nedarim-form/shas/me/route')
    const j = await (await GET(req(`me?session=${encodeURIComponent(session)}`))).json()
    expect(j).toMatchObject({ ok: true, learner: { fullName: 'משה כהן' } })
    expect(j.commitments).toHaveLength(1)
  })
})
