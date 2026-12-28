import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { availableVoucherKinds, maternityFaxPdf, type VoucherAid, type VoucherSet } from './maternityVouchersFor'

const now = new Date('2026-12-28T10:00:00Z')
const aid = (o: Partial<VoucherAid> = {}): VoucherAid => ({
  id: 'a1', status: 'active', birth_type: 'live', birth_date: '2026-12-10', six_weeks_end: null, eligibility_extended: null,
  recovery_end_override: null, recovery_home: 'טלזסטון', recovery_arrived: null, is_twins: false, recovery_eligibility_days: 2,
  voucher_serial: '10122026.1234', wants_food_card: true, wants_recovery: true, card_voucher_status: 'issued',
  card_status: 'loaded', card_load_status: 'loaded', card_tlush_id: 't', card_picked_up_at: null, card_center_id: 'c1', ...o,
})

describe('שוברי יולדת לפי דרישה — מה זמין', () => {
  it.each<[string, Partial<VoucherAid>, string[]]>([
    ['שני השוברים', {}, ['card', 'recovery']],
    ['טרם אושרה', { status: 'pending' }, []],
    ['הכרטיס כבר נאסף — אין שובר כרטיס שני', { card_picked_up_at: '2026-12-20' }, ['recovery']],
    ['ממתינה למלאי', { card_status: 'awaiting_stock' }, ['recovery']],
    ['הטעינה בוטלה', { card_load_status: 'unloaded' }, ['recovery']],
    ['לא ביקשה כרטיס', { wants_food_card: false }, ['recovery']],
    ['כבר הגיעה לבית ההחלמה', { recovery_arrived: true }, ['card']],
    ['אחרי 5 שבועות — רק כרטיס', { birth_date: '2026-11-20' }, ['card']],
    ['פג הכול', { birth_date: '2026-10-01' }, []],
    ['הארכה ידנית', { birth_date: '2026-10-01', six_weeks_end: '2027-01-02', eligibility_extended: true }, ['card', 'recovery']],
  ])('%s', (_n, o, want) => expect(availableVoucherKinds(aid(o), now)).toEqual(want))
})

describe('PDF לפקס', () => {
  it('שני השוברים בקובץ אחד', async () => {
    const center = { name: 'מוקד', city: 'בני ברק', address: 'רבי עקיבא 90', pickup_days: 'א-ה', pickup_hours: '09:00-14:00' }
    const q = { select: () => q, eq: async () => ({ data: [center], error: null }), maybeSingle: async () => ({ data: null }) }
    const set: VoucherSet = {
      aid: aid(), kinds: ['card', 'recovery'], familyName: 'כהן', motherName: 'כהן רבקה',
      ben: { email: null, full_name: 'משה', family_name: 'כהן', spouse_name: 'רבקה', id_number: '1', spouse_id_number: '312345678', address: 'הרב קוק 12', city: 'בני ברק', phone: '0501234567', spouse_phone: '0527654321' },
    }
    const pdf = await maternityFaxPdf({ from: () => q } as never, set)
    if (process.env.FAX_OUT) (await import('fs')).writeFileSync(process.env.FAX_OUT, pdf)
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2)
  })
})
