import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { outOfRefReason } from '@/lib/outOfRefReason'
import { matchFamilyByPhoneAndId } from '@/lib/holidayCardActivation'

// הפעלת כרטיס בקו השלבים: הכול דמה (בלי מסד ובלי נדרים), והדגל נבדק דלוק וכבוי.
const { data, dist, cards, rules } = vi.hoisted(() => ({
  data: {
    findMembersByPhone: vi.fn(), latestDistribution: vi.fn(), getRecipient: vi.fn(),
    centerOpening: vi.fn(), isCenterPostponed: vi.fn().mockResolvedValue(false), loadCard: vi.fn(), clearFailedCard: vi.fn(),
  },
  dist: {
    getOpenDistribution: vi.fn(), isRegistrationDeadlinePassed: vi.fn().mockResolvedValue(false),
    registerToOpenDistribution: vi.fn(), testDistributionFor: vi.fn(),
    getLiveDistribution: vi.fn(),
  },
  cards: { linkHolidayCard: vi.fn() },
  rules: { getDistRules: vi.fn() },
}))
vi.mock('./holidaysData', async (orig) => ({ ...(await orig<typeof import('./holidaysData')>()), ...data }))
vi.mock('@/lib/holidayDistributions', () => dist)
vi.mock('@/lib/holidayCards', () => cards)
vi.mock('@/lib/holidayDistRules', async (orig) => ({ ...(await orig<typeof import('@/lib/holidayDistRules')>()), ...rules }))
vi.mock('@/lib/holidayPhoneMessages', () => ({
  getHolidayMessages: async () => Object.fromEntries(Object.entries({
    phase_menu: 'תפריט רגיל', phase_menu_dist: 'תפריט החלוקה', activation_ask_id: 'לשיוך הקישו תז של הבעל או האשה', activation_ask_id_single: 'לשיוך הקישו את מספר הזהות', identify: 'שלום {name}', failed: 'תקלה',
    card_phone_unknown: 'המספר אינו רשום', card_id_not_on_phone: 'הזהות אינה על המספר',
    card_pickup_closed: 'האיסוף טרם נפתח', card_ask: 'הקישו את מספר הכרטיס', card_readback: 'הקשתם {card}, לאישור 1',
    card_success: 'הכרטיס חובר ונטען', card_failed: 'החיבור נכשל {reason}', card_invalid: 'מספר כרטיס שגוי',
    pending_approval: 'ממתין לאישור', card_no_center: 'לא נבחר מוקד', card_center_not_open: 'המוקד טרם נפתח',
    card_already: 'כבר חובר כרטיס', family_rejected: 'תקלה בסדר הדורות', family_rejected_noreason: 'הרישום נדחה במערכת', family_rejected_reason: 'הרישום נדחה. סיבה: {reason}', lineage_fault_notice: 'עדכנו שוב את סדר הדורות', card_deep_review: 'סדר הדורות בבדיקה',
  }).map(([k, text]) => [k, { text }])),
}))

import { dispatch } from '../index'

const ID = '123456782'
const CARD = '1234567812345678'
const ben = {
  id: 'b1', family_name: 'כהן', full_name: 'משה', spouse_name: null, id_number: ID, spouse_id_number: null,
  is_active: true, eligibility_status: 'approved', nedarimIdHoliday: null,
}
const cd = { id: 'd1', amount_per_family: 250, card_expiry: '2027-05-01', test_mode: false, pickup_open: true }
const rec = { id: 'r1', center_id: 'c1', approval_status: 'approved', card_number: null, load_status: 'pending' }

let n = 0
const call = (p: Record<string, string> = {}) =>
  dispatch('main', 'main-secret-1', 'holidays', { PBXphone: '0501234567', PBXcallId: `act-${n++}`, ...p })
const text = (r: { body: unknown }) => JSON.stringify(r.body)

beforeEach(() => {
  vi.clearAllMocks()
  process.env.TECHNOLINE_MAIN_SECRET = 'main-secret-1'
  dist.getLiveDistribution.mockResolvedValue({ id: 'd1', name: 'חנוכה', year: 'תשפ"ז' })
  dist.isRegistrationDeadlinePassed.mockResolvedValue(false)
  rules.getDistRules.mockResolvedValue({ phase: 'distribution', phoneOnly: false, hoursPublished: true, phoneNumber: '', testPhones: [] })
  data.latestDistribution.mockResolvedValue(cd)
  data.getRecipient.mockResolvedValue(rec)
  data.centerOpening.mockResolvedValue({ pickup_open_at: '2020-04-01', pickup_ended_at: null })
  data.findMembersByPhone.mockResolvedValue([ben])
})
afterEach(() => { delete process.env.HOLIDAY_CARD_ACTIVATION })

describe('matchFamilyByPhoneAndId', () => {
  it('ת"ז תואמת (גם של בן/בת הזוג, גם בלי אפס מוביל)', () => {
    expect(matchFamilyByPhoneAndId([{ id: 'a', id_number: '012345678' }], '12345678')).toEqual({ ok: true, familyId: 'a' })
    expect(matchFamilyByPhoneAndId([{ id: 'a', id_number: '1', spouse_id_number: ID }], ID)).toEqual({ ok: true, familyId: 'a' })
  })
  it('טלפון לא רשום / ת"ז לא תואמת / ת"ז ריקה — נחסם', () => {
    expect(matchFamilyByPhoneAndId([], ID)).toEqual({ ok: false, reason: 'phone_unknown' })
    expect(matchFamilyByPhoneAndId([{ id: 'a', id_number: ID }], '999999998')).toEqual({ ok: false, reason: 'id_not_on_phone' })
    expect(matchFamilyByPhoneAndId([{ id: 'a', id_number: ID }], '')).toEqual({ ok: false, reason: 'id_not_on_phone' })
    expect(matchFamilyByPhoneAndId([{ id: 'a', id_number: null }], '000000000')).toEqual({ ok: false, reason: 'id_not_on_phone' })
  })
})

describe('הפעלת כרטיס בקו החגים', () => {
  // 06.12: בשלב "החלוקה פתוחה" מקש 1 הוא שיוך הכרטיס תמיד — בלי תלות בדגל.
  it('שלב החלוקה: תפריט 4 המקשים, ומקש 1 מבקש ת"ז לשיוך (גם בלי הדגל)', async () => {
    expect(text(await call())).toContain('תפריט החלוקה')
    expect(text(await call({ menu_pick: '1' }))).toContain('act_id')
  })

  it('06.12: נשואים שומעים "הבעל או האשה", אחרים — נוסח כללי', async () => {
    expect(text(await call({ menu_pick: '1' }))).toContain('לשיוך הקישו את מספר הזהות')
    data.findMembersByPhone.mockResolvedValue([{ ...ben, marital_status: 'נשוי' }])
    expect(text(await call({ menu_pick: '1' }))).toContain('של הבעל או האשה')
  })

  it('טלפון לא רשום — הודעה, בלי בקשת כרטיס', async () => {
    process.env.HOLIDAY_CARD_ACTIVATION = '1'
    data.findMembersByPhone.mockResolvedValue([])
    const r = await call({ menu_pick: '1' })
    expect(text(r)).toContain('המספר אינו רשום')
    expect(text(r)).not.toContain('crd_num')
  })

  it('ת"ז לא תואמת — בקשה חוזרת, ואחרי 3 ניסיונות ניתוק בלי חיבור', async () => {
    process.env.HOLIDAY_CARD_ACTIVATION = '1'
    expect(text(await call({ menu_pick: '1', act_id: '999999998' }))).toContain('act_id2')
    const r = await call({ menu_pick: '1', act_id: '999999998', act_id2: '999999998', act_id3: '999999998' })
    expect(text(r)).toContain('הזהות אינה על המספר')
    expect(text(r)).not.toContain('crd_num')
    expect(cards.linkHolidayCard).not.toHaveBeenCalled()
  })

  it('טלפון רשום + ת"ז תואמת — מבקש כרטיס, ואז שיוך וטעינה של סכום החלוקה (דמה)', async () => {
    process.env.HOLIDAY_CARD_ACTIVATION = '1'
    expect(text(await call({ menu_pick: '1', act_id: ID }))).toContain('crd_num')
    cards.linkHolidayCard.mockResolvedValue({ ok: true })
    data.loadCard.mockResolvedValue({ outcomes: [{ ok: true }] })
    const r = await call({ menu_pick: '1', act_id: ID, crd_num: CARD, crd_ok: '1' })
    expect(text(r)).toContain('הכרטיס חובר ונטען')
    expect(data.loadCard).toHaveBeenCalledWith([expect.objectContaining({ recipientId: 'r1' })], 250, expect.anything())
  })

  it('האיסוף טרם נפתח — לא מבקש ת"ז', async () => {
    process.env.HOLIDAY_CARD_ACTIVATION = '1'
    data.latestDistribution.mockResolvedValue({ ...cd, pickup_open: false })
    expect(text(await call({ menu_pick: '1' }))).toContain('האיסוף טרם נפתח')
  })
  // 06.12: מצב הכרטסת גובר על שורת חלוקה מאושרת.
  it('נדחה ידנית — אין בקשת כרטיס ואין שיוך, גם עם שורה מאושרת', async () => {
    process.env.HOLIDAY_CARD_ACTIVATION = '1'
    data.findMembersByPhone.mockResolvedValue([{ ...ben, eligibility_status: 'rejected' }])
    const r = await call({ menu_pick: '1', act_id: ID, crd_num: CARD, crd_ok: '1' })
    expect(text(r)).toContain('הרישום נדחה במערכת')
    expect(cards.linkHolidayCard).not.toHaveBeenCalled()
  })

  // 🔴 16.12 (שלמה): נדחה ידנית לא נכנס לשלוחה בכלל ושומע את הסיבה; נדחה אוטומטית שומע הודעה ונכנס.
  it('נדחה ידנית — נחסם כבר בכניסה לקו, עם הסיבה', async () => {
    process.env.HOLIDAY_CARD_ACTIVATION = '1'
    data.findMembersByPhone.mockResolvedValue([{ ...ben, eligibility_status: 'rejected', rejection_reason: 'אינכם רשומים כצאצאים' }])
    const r = text(await call({}))
    expect(r).toContain('הרישום נדחה. סיבה: אינכם רשומים כצאצאים')
    expect(r).not.toContain('menu_pick')
  })
  it('נדחה אוטומטית — בכניסה לקו הודעה ואחריה התפריט, ומשייך וטוען', async () => {
    process.env.HOLIDAY_CARD_ACTIVATION = '1'
    const autoBen = { ...ben, eligibility_status: 'rejected', deep_review_reason: outOfRefReason(3, 'פלוני'), rejection_reason: 'סדר הדורות אינו תקין' }
    data.findMembersByPhone.mockResolvedValue([autoBen])
    const entry = text(await call({}))
    expect(entry).toContain('עדכנו שוב את סדר הדורות')
    expect(entry).toContain('menu_pick')
    cards.linkHolidayCard.mockResolvedValue({ ok: true })
    data.loadCard.mockResolvedValue({ outcomes: [{ ok: true }] })
    const r = await call({ menu_pick: '1', act_id: ID, crd_num: CARD, crd_ok: '1' })
    expect(text(r)).toContain('הכרטיס חובר ונטען')
    expect(data.loadCard).toHaveBeenCalled()
  })

  // 🔓 14.12 (שלמה): בדיקה מעמיקה משייכת וטוענת — הסטטוס עצמו לא משתנה.
  it('בדיקה מעמיקה — משייך וטוען כרגיל', async () => {
    process.env.HOLIDAY_CARD_ACTIVATION = '1'
    data.findMembersByPhone.mockResolvedValue([{ ...ben, eligibility_status: 'deep_review' }])
    expect(text(await call({ menu_pick: '1', act_id: ID }))).toContain('crd_num')
    cards.linkHolidayCard.mockResolvedValue({ ok: true })
    data.loadCard.mockResolvedValue({ outcomes: [{ ok: true }] })
    const r = await call({ menu_pick: '1', act_id: ID, crd_num: CARD, crd_ok: '1' })
    expect(text(r)).toContain('הכרטיס חובר ונטען')
    expect(text(r)).not.toContain('סדר הדורות בבדיקה')
    expect(data.loadCard).toHaveBeenCalled()
  })
})

describe('🔴 סולמית שנשארה מההקשה הקודמת (SKIP) אינה ניסיון', () => {
  const base = { menu_pick: '1', act_id: ID }
  it('ת"ז ואחריה סולמית: שאלת הכרטיס חוזרת, בלי "מספר כרטיס שגוי"', async () => {
    const r = await call({ ...base, crd_num: 'SKIP' })
    expect(r.body).toMatchObject({ name: 'crd_num2' })
    expect(text(r)).not.toContain('מספר כרטיס שגוי')
  })
  it('אחרי הסולמית הכרטיס משויך כרגיל', async () => {
    cards.linkHolidayCard.mockResolvedValue({ ok: true, linked: true })
    data.loadCard.mockResolvedValue({ outcomes: [{ ok: true }] })
    expect((await call({ ...base, crd_num: 'SKIP', crd_num2: CARD })).body).toMatchObject({ name: 'crd_ok2' })
    expect(text(await call({ ...base, crd_num: 'SKIP', crd_num2: CARD, crd_ok2: '1' }))).toContain('הכרטיס חובר ונטען')
  })
  it('נשארים 3 ניסיונות אמיתיים לכרטיס', async () => {
    const two = { ...base, crd_num: 'SKIP', crd_num2: '1', crd_num3: '2' }
    expect((await call(two)).body).toMatchObject({ name: 'crd_num4' })
    expect(text(await call({ ...two, crd_num4: '3' }))).not.toContain('crd_num5')
  })
  it('ת"ז שגויה ואחריה סולמית: ההודעה נשמעת שוב והניסיון לא נשרף', async () => {
    const r = await call({ menu_pick: '1', act_id: '999999998', act_id2: 'SKIP' })
    expect(r.body).toMatchObject({ name: 'act_id3' })
    expect(text(r)).toContain('הזהות אינה על המספר')
    expect((await call({ menu_pick: '1', act_id: '999999998', act_id2: 'SKIP', act_id3: ID })).body).toMatchObject({ name: 'crd_num' })
  })
})
