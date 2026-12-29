// שוברים לפי דרישה בשלוחת היולדות — שיחה מלאה, בלי מסד, מייל או פקס אמיתיים.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const m = vi.hoisted(() => {
  const store = new Map<string, string>()
  const table = {
    select: () => ({ eq: (_c: string, key: string) => ({ maybeSingle: async () => ({ data: store.has(key) ? { value: store.get(key) } : null }) }) }),
    insert: async (r: { key: string; value: string }) => { if (store.has(r.key)) return { error: { message: 'dup' } }; store.set(r.key, r.value); return { error: null } },
    upsert: async (r: { key: string; value: string }) => { store.set(r.key, r.value); return { error: null } },
    delete: () => ({ eq: async (_c: string, key: string) => { store.delete(key); return { error: null } } }),
  }
  return {
    store, db: { from: () => table }, load: vi.fn(), email: vi.fn(), pdf: vi.fn(), sendFax: vi.fn(),
    data: { findActiveAid: vi.fn(), isCardRegistered: vi.fn(), setCardNumber: vi.fn(), logActivity: vi.fn() },
  }
})
vi.mock('./maternityData', () => m.data)
vi.mock('@/lib/apiAuth', () => ({ getServiceClient: () => m.db }))
vi.mock('../interaction', async (orig) => ({ ...await orig<typeof import('../interaction')>(), sendFax: m.sendFax }))
vi.mock('@/lib/maternityVouchersFor', () => ({
  MATERNITY_FAX_SCOPE: 'maternity', loadVoucherSet: m.load, emailMaternityVouchers: m.email, maternityFaxPdf: m.pdf,
}))
vi.mock('@/lib/maternityPhoneMessages', async (orig) => {
  const o = await orig<typeof import('@/lib/maternityPhoneMessages')>()
  return { ...o, getMaternityMessages: async () => o.defaultMessages() }
})
import { dispatch } from '../index'
import { validateResult } from '../schema'

let n = 0
const call = async (p: Record<string, string> = {}, callId = `v-${n}`) => {
  const r = await dispatch('main', 's', 'maternity', { PBXphone: '0501234567', PBXcallId: callId, ...p })
  expect(validateResult(r.body).ok).toBe(true)
  return r
}
const text = (r: { body: unknown }) => JSON.stringify(r.body)
const ID = '312345678', FAX = '036123456'
const REQ = 'holiday_fax_req:maternity:f1'

beforeEach(() => {
  n++; m.store.clear(); process.env.TECHNOLINE_MAIN_SECRET = 's'
  vi.spyOn(console, 'log').mockImplementation(() => {}); vi.spyOn(console, 'error').mockImplementation(() => {})
  for (const f of [m.load, m.email, m.pdf, m.sendFax, ...Object.values(m.data)]) f.mockReset()
  m.data.findActiveAid.mockResolvedValue({ kind: 'active', family: { id: 'f1' }, familyName: 'כהן',
    aid: { id: 'a1', status: 'active', card_number: null, card_load_status: 'loaded' } })
  m.data.isCardRegistered.mockResolvedValue(false)
  m.load.mockResolvedValue({ aid: { id: 'a1' }, kinds: ['card'], familyName: 'כהן', ben: { id_number: '012345674', spouse_id_number: ID } })
  m.email.mockResolvedValue('sent'); m.pdf.mockResolvedValue(new Uint8Array([1]))
  m.sendFax.mockResolvedValue({ ok: true, data: { faxCode: 'F1' } })
})

describe('תפריט השוברים', () => {
  it('יש שובר — תפריט; 1 או בלי בחירה — חיבור כרטיס', async () => {
    expect((await call()).body).toMatchObject({ type: 'simpleMenu', name: 'mat_svc', enabledKeys: '1,2,3' })
    for (const v of ['1', 'ERROR']) expect((await call({ mat_svc: v })).body).toMatchObject({ type: 'getDTMF', name: 'card1' })
  })
  it('אין שובר, או תקלה בבדיקה — ישר לכרטיס כמו קודם', async () => {
    m.load.mockResolvedValue(null)
    expect((await call()).body).toMatchObject({ name: 'card1' })
    m.load.mockRejectedValue(new Error('db'))
    expect((await call()).body).toMatchObject({ name: 'card1' })
  })
  it('לידה שטרם אושרה — בלי תפריט', async () => {
    m.data.findActiveAid.mockResolvedValue({ kind: 'active', family: { id: 'f1' }, familyName: 'כהן', aid: { id: 'a1', status: 'pending' } })
    await call({ mat_svc: '2' })
    expect(m.email).not.toHaveBeenCalled()
  })
})

describe('מייל', () => {
  it('נשלח פעם אחת גם כשהפנייה מגיעה פעמיים', async () => {
    const [a, b] = await Promise.all([call({ mat_svc: '2' }), call({ mat_svc: '2' })])
    expect(text(a)).toContain('נשלחו למייל'); expect(text(b)).toContain('נשלחו למייל')
    expect(m.email).toHaveBeenCalledTimes(1)
  })
  it('אין מייל / כשל — ההודעה המתאימה', async () => {
    m.email.mockResolvedValue('no_email')
    expect(text(await call({ mat_svc: '2' }))).toContain('לא מעודכנת')
    m.email.mockRejectedValue(new Error('x'))
    expect(text(await call({ mat_svc: '2' }, 'other'))).toContain('לא הצליחה')
  })
})

describe('פקס', () => {
  const full = { mat_svc: '3', mf_id: ID, mf_fx: FAX }
  it('ת"ז, מספר פקס, שליחה ומעקב מסירה', async () => {
    expect((await call({ mat_svc: '3' })).body).toMatchObject({ name: 'mf_id', maskLog: true })
    expect((await call({ mat_svc: '3', mf_id: ID })).body).toMatchObject({ name: 'mf_fx' })
    expect(text(await call(full))).toContain('נשלחו לפקס')
    expect(m.sendFax).toHaveBeenCalledWith(expect.objectContaining({ to: FAX }))
    expect(JSON.parse(m.store.get(REQ)!)).toMatchObject({ status: 'sending', faxCode: 'F1', idLast3: '678' })
    expect(m.store.get(REQ)).not.toContain(ID)
  })
  it('ת"ז של משפחה אחרת — אין שליחה', async () => {
    expect((await call({ ...full, mf_id: '111111118' })).body).toMatchObject({ name: 'mf_id2' })
    expect(m.sendFax).not.toHaveBeenCalled()
  })
  it('מספר פקס שגוי — ניסיון נוסף', async () => {
    expect((await call({ ...full, mf_fx: '123' })).body).toMatchObject({ name: 'mf_fx2' })
  })
  it('פעם אחת ביום; פנייה כפולה של אותה שיחה שומעת "נשלחו"', async () => {
    await call(full)
    expect(text(await call(full))).toContain('נשלחו לפקס')
    expect(text(await call(full, 'later'))).toContain('כבר נשלחו')
    expect(m.sendFax).toHaveBeenCalledTimes(1)
  })
  it('כשל בשליחה — נרשם למשרד, והיום לא ננעל', async () => {
    m.sendFax.mockResolvedValue({ ok: false, error: 'busy' })
    expect(text(await call(full))).toContain('התקבלה')
    expect(JSON.parse(m.store.get(REQ)!)).toMatchObject({ status: 'pending', reason: 'send_failed' })
    expect([...m.store.keys()].some(k => k.startsWith('maternity_fax_day'))).toBe(false)
  })
  it('מצב "רישום בלבד" — נרשם בלי לשלוח', async () => {
    m.store.set('holiday_fax_mode:maternity', 'register')
    await call(full)
    expect(m.sendFax).not.toHaveBeenCalled()
    expect(JSON.parse(m.store.get(REQ)!)).toMatchObject({ reason: 'register_only' })
  })
})
