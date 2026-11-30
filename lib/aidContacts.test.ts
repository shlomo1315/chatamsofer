import { describe, expect, it } from 'vitest'
import { contactErrors, EMPTY_CONTACTS, parseContacts } from './aidContacts'

const ok = { rabbiName: 'הרב דוגמה', rabbiRole: 'מו"ץ', rabbiPhone: '0501234567', askanName: '', askanPhone: '' }

describe('אנשי קשר בטופס הסיוע', () => {
  it('שם וטלפון של הרב חובה', () => {
    expect(Object.keys(contactErrors(EMPTY_CONTACTS)).sort()).toEqual(['rabbiName', 'rabbiPhone'])
  })
  it('רב תקין בלי עסקן עובר', () => {
    expect(contactErrors(ok)).toEqual({})
  })
  it('טלפון רב לא תקין נדחה, ונייח מתקבל', () => {
    expect(contactErrors({ ...ok, rabbiPhone: '123' }).rabbiPhone).toBeTruthy()
    expect(contactErrors({ ...ok, rabbiPhone: '021234567' })).toEqual({})
  })
  it('עסקן: טלפון בלי שם נדחה, וטלפון לא תקין נדחה', () => {
    expect(contactErrors({ ...ok, askanPhone: '0527654321' }).askanName).toBeTruthy()
    expect(contactErrors({ ...ok, askanName: 'עסקן דוגמה', askanPhone: '12' }).askanPhone).toBeTruthy()
    expect(contactErrors({ ...ok, askanName: 'עסקן דוגמה', askanPhone: '0527654321' })).toEqual({})
  })
  it('parseContacts חותך ערכים ומתעלם מ-JSON שבור', () => {
    expect(parseContacts('לא json')).toEqual(EMPTY_CONTACTS)
    expect(parseContacts(JSON.stringify({ ...ok, rabbiName: 'א'.repeat(500) })).rabbiName).toHaveLength(120)
  })
})
