import { describe, it, expect } from 'vitest'
import { buildBenefitsHistory, deliveredTotals, onTheWayTotals, dayStamp } from './benefitsHistory'

describe('dayStamp', () => {
  it('תאריך עברי + לועזי + חודש לקיבוץ', () => {
    const d = dayStamp('2026-11-30')!
    expect(d.g).toBe('30.11.2026')
    expect(d.h).toBe('כ׳ כסלו תשפ״ז')
    expect(d.ym).toBe('כסלו תשפ״ז')
  })
  it('חותמת זמן אחרי חצות בישראל נספרת ליום הישראלי', () => {
    // 22:30 UTC = 00:30 שעון ישראל ביום שאחרי
    expect(dayStamp('2026-11-29T22:30:00Z')!.iso).toBe('2026-11-30')
  })
  it('ערך פגום לא זורק', () => {
    expect(dayStamp('not-a-date')).toBeNull()
    expect(dayStamp(null)).toBeNull()
  })
})

describe('buildBenefitsHistory', () => {
  const data = buildBenefitsHistory({
    registeredAt: '2026-08-10T10:00:00Z',
    distributions: [
      { id: 'd1', approval_status: 'approved', load_status: 'loaded', registered_at: '2026-09-03', approved_at: '2026-09-06', loaded_at: '2026-09-24', distribution: [{ name: 'תשרי', year: "תשפ''ז", amount_per_family: 500 }] },
      { id: 'd2', approval_status: 'approved', registered_at: '2026-11-26', approved_at: '2026-11-30', distribution: { name: 'חנוכה', year: 'תשפ״ז', amount_per_family: 250 } },
      { id: 'd3', approval_status: 'rejected', registered_at: '2026-11-26', distribution: { name: 'חנוכה', year: 'תשפ״ז', amount_per_family: 250 } },
    ],
    maternity: [{ id: 'm1', status: 'active', created_at: '2026-10-21', approved_at: '2026-10-22', card_load_status: 'unloaded', card_load_amount: 600, card_loaded_at: '2026-10-25', recovery_amount: 1950, recovery_amount_status: 'executed', recovery_amount_at: '2026-10-26', recovery_nights: 3 }],
    loans: [
      { id: 'l1', status: 'active', amount: 8000, approved_amount: 8000, created_at: '2026-09-15', approved_at: '2026-10-06' },
      { id: 'l2', status: 'inquiry', amount: 10000, created_at: '2026-12-02' },
      { id: 'l3', status: 'awaiting_rabbi_form', amount: 5000, created_at: '2026-12-03' },
    ],
    legacyLoans: [{ id: 'g1', file_number: '1184', fund: null, approved_amount: 15000, taken_amount: 15000, installments: 24 }],
    pastBenefits: { loan: true, loan_amount: '30,000', holiday_grant: true, pesach_5786: true, shavuot_5786: true, food_card: true, update_topics: ['הלוואות'] },
  })
  const byId = (id: string) => data.items.find(i => i.id === id)!

  it('דולר ושקל לא מתחברים, ורק מה שנמסר נספר', () => {
    const sys = data.items.filter(i => i.era === 'sys')
    expect(deliveredTotals(sys)).toEqual({ ILS: 500 + 600 + 1950, USD: 8000 })
    expect(onTheWayTotals(sys)).toEqual({ ILS: 250, USD: 10000 })
  })
  it('חלוקה שנדחתה מסומנת ולא נספרת', () => {
    expect(byId('hol-d3').rejected).toBe(true)
    expect(byId('hol-d3').counted).toBe(false)
  })
  it('שנה עם גרשיים כפולים מנורמלת, ו-join כמערך נקרא', () => {
    expect(byId('hol-d1').title).toBe('תשרי תשפ״ז · כרטיס מזון')
  })
  it('טיוטת awaiting_rabbi_form אינה מוצגת', () => {
    expect(data.items.some(i => i.id === 'loan-l3')).toBe(false)
  })
  it('הלוואה פעילה בלי disbursed_at נחשבת שהופקדה', () => {
    expect(byId('loan-l1').counted).toBe(true)
    expect(byId('loan-l2').state).toBe('wait')
  })
  it('יולדת: כרטיס ובית החלמה הם שני פריטים', () => {
    expect(byId('mat-card-m1').counted).toBe(true)
    expect(byId('mat-rec-m1').amount).toBe(1950)
  })
  it('מלפני המערכת: הצהרה בלי סכום = null ולא אפס', () => {
    expect(byId('pre-pesach_5786').amount).toBeNull()
    expect(byId('pre-food_card').counted).toBe(false)
  })
  it('פער בין הטופס לקובץ הגמ"ח: שתי שורות והערה', () => {
    expect(byId('legacy-g1').counted).toBe(true)
    const decl = byId('pre-loan_amount')
    expect(decl.amount).toBe(30000)
    expect(decl.counted).toBe(false)
    expect(decl.note).toBe('בטופס נכתב $30,000, ובקובץ הגמ״ח רשום $15,000')
  })
  it('נושאי עדכונים ותאריך רישום', () => {
    expect(data.topics).toEqual(['הלוואות'])
    expect(data.registered?.g).toBe('10.08.2026')
    expect(data.hasWidowCase).toBe(false)
  })
})
