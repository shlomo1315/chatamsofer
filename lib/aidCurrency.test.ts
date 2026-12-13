import { describe, it, expect } from 'vitest'
import { detectCurrency, aidMoney, normCurrency } from './aidCurrency'
import { parseManagerReply } from './aidDepartmentV2'
import { financialAidApplicantEmail } from './emailTemplates'

// 13.12.2026: המנהל ענה "מאושר 1000$" — הסכום הוצג ונשלח כ-1,000 ₪.

describe('מטבע הסכום המאושר בסיוע', () => {
  it('זיהוי דולרים בתשובת המנהל', () => {
    for (const t of ['מאושר 1000$', 'מאושר $1000', 'מאושר 1000 דולר', 'מאושר 1,000 דולרים', 'approved 1000 USD']) {
      expect(detectCurrency(t)).toBe('USD')
    }
  })

  it('שקלים מפורשים, או בלי ציון מטבע', () => {
    expect(detectCurrency('מאושר 6000 ₪')).toBe('ILS')
    expect(detectCurrency('מאושר 6000 ש"ח')).toBe('ILS')
    expect(detectCurrency('מאושר 6000')).toBeNull()
  })

  it('parseManagerReply מחזיר מטבע', () => {
    expect(parseManagerReply('מאושר 1000$ ᐧ')).toEqual({ decision: 'approved', amount: 1000, currency: 'USD' })
    expect(parseManagerReply('מאושר 6,000')).toEqual({ decision: 'approved', amount: 6000, currency: 'ILS' })
    expect(parseManagerReply('לא מאושר').decision).toBe('rejected')
  })

  it('עיצוב סכום', () => {
    expect(aidMoney(1000, 'USD')).toBe('1,000 $')
    expect(aidMoney(6000)).toBe('6,000 ₪')
    expect(aidMoney(6000, 'xx')).toBe('6,000 ₪')
    expect(normCurrency('usd')).toBe('USD')
  })

  it('המייל למבקש בדולרים', () => {
    const usd = financialAidApplicantEmail({ name: 'בדיקה', requestNo: 1005, approved: true, amount: 1000, currency: 'USD' })
    expect(usd.html).toContain('1,000 $')
    expect(usd.html).not.toContain('1,000 ₪')
    const ils = financialAidApplicantEmail({ name: 'בדיקה', requestNo: 1005, approved: true, amount: 1000 })
    expect(ils.html).toContain('1,000 ₪')
  })
})
