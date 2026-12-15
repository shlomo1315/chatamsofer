import { describe, expect, it } from 'vitest'
import { contactErrors, EMPTY_CONTACTS, parseContacts, referrerName } from './aidContacts'

const rabbi = { rabbiName: 'הרב דוגמה', rabbiRole: 'מו"ץ', rabbiPhone: '0501234567', askanName: '', askanPhone: '' }
const askan = { ...EMPTY_CONTACTS, askanName: 'עסקן דוגמה', askanPhone: '0527654321' }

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
    expect(contactErrors({ ...rabbi, rabbiPhone: '021234567' })).toEqual({})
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
