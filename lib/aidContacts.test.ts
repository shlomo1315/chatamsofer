import { describe, expect, it } from 'vitest'
import { contactErrors, EMPTY_CONTACTS, firstContactError, isRealContactPhone, OWN_PHONE_MSG, parseContacts, referrerName } from './aidContacts'

const rabbi = { rabbiName: 'הרב דוגמה', rabbiRole: 'מו"ץ', rabbiPhone: '0504182736', askanName: '', askanPhone: '' }
const askan = { ...EMPTY_CONTACTS, askanName: 'עסקן דוגמה', askanPhone: '0527158493' }

describe('אנשי קשר בטופס הסיוע', () => {
  it('בלי רב ובלי עסקן נדחה', () => {
    expect(Object.keys(contactErrors(EMPTY_CONTACTS)).sort()).toEqual(['rabbiName', 'rabbiPhone'])
  })
  it('רב תקין בלי עסקן עובר', () => {
    expect(contactErrors(rabbi)).toEqual({})
  })
  it('עסקן תקין בלי רב נדחה — הרב חובה', () => {
    expect(Object.keys(contactErrors(askan)).sort()).toEqual(['rabbiName', 'rabbiPhone'])
  })
  it('רב בלי טלפון נדחה גם כשיש עסקן שלם', () => {
    expect(contactErrors({ ...askan, rabbiName: 'רב בלי טלפון' }).rabbiPhone).toBeTruthy()
  })
  it('עסקן חלקי לא חוסם כשהרב שלם, אבל טלפון עסקן שגוי נדחה', () => {
    expect(contactErrors({ ...rabbi, askanName: 'עסקן בלי טלפון' })).toEqual({})
    expect(contactErrors({ ...rabbi, askanName: 'עסקן', askanPhone: '12' }).askanPhone).toBeTruthy()
  })
  it('טלפון רב לא תקין נדחה, ונייח מתקבל', () => {
    expect(contactErrors({ ...rabbi, rabbiPhone: '123' }).rabbiPhone).toBeTruthy()
    expect(contactErrors({ ...rabbi, rabbiPhone: '025381946' })).toEqual({})
  })
  it('referrerName: הרב אם שלם, אחרת העסקן', () => {
    expect(referrerName(rabbi)).toContain('הרב דוגמה')
    expect(referrerName(askan)).toContain('עסקן דוגמה')
  })
  it('parseContacts חותך ערכים ומתעלם מ-JSON שבור', () => {
    expect(parseContacts('לא json')).toEqual(EMPTY_CONTACTS)
    expect(parseContacts(JSON.stringify({ ...rabbi, rabbiName: 'א'.repeat(500) })).rabbiName).toHaveLength(120)
  })
})

describe('טלפון אמיתי לרב ולעסקן (16.12.2026)', () => {
  it('נדחים מספרי מילוי וקידומות שאינן קיימות', () => {
    for (const bad of ['0500000000', '0521111111', '0541234567', '0549876543', '021111111', '061234567', '012345678', '0710000000']) {
      expect(isRealContactPhone(bad)).toBe(false)
    }
  })
  it('נייד ונייח אמיתיים מתקבלים, גם עם מקפים', () => {
    for (const ok of ['052-7158493', '0533142857', '02-5381946', '037654328', '0732223344']) expect(isRealContactPhone(ok)).toBe(true)
  })
  it('הטלפון של המבקש עצמו נדחה כטלפון הרב או העסקן', () => {
    const rabbi2 = { ...EMPTY_CONTACTS, rabbiName: 'הרב', rabbiPhone: '052-7158493' }
    expect(contactErrors(rabbi2, ['0527158493']).rabbiPhone).toBe(OWN_PHONE_MSG)
    expect(firstContactError(rabbi2, ['0527158493'])).toBe(OWN_PHONE_MSG)
    expect(firstContactError(rabbi2, ['0548889911'])).toBe('')
  })
})
