import { describe, it, expect } from 'vitest'
import {
  validateWidowExtras, validateSubmitter, identityRecord, identityFlag, duplicateKeys, widowAidType, toWidowMarital,
  FOR_OTHER_REJECTED, SELF_ONLY_NOTICE, type WidowExtras,
} from './aidWidows'

const sub = { name: 'דוד כהן', idNumber: '000000018', phone: '0501234567', email: 'a@b.co', relation: 'בן/בת', relationText: '' }
const base: WidowExtras = {
  maritalStatus: 'אלמנה', deceasedDate: '2020-01-01', childrenCount: 2, consent: true,
  forOther: false, recipientId: '123456782',
}

describe('validateWidowExtras', () => {
  it('תקין עבור אלמנה', () => expect(validateWidowExtras(base)).toBeNull())
  it('בלי הסכמה נחסם', () => expect(validateWidowExtras({ ...base, consent: false })).toMatch(/אין התחייבות/))
  it('אלמנה בלי תאריך פטירה נחסמת', () => expect(validateWidowExtras({ ...base, deceasedDate: '' })).toMatch(/פטירה/))
  it('תאריך פטירה עתידי נחסם', () => expect(validateWidowExtras({ ...base, deceasedDate: '2999-01-01' })).toMatch(/פטירה/))
  it('נשואים לא צריכים תאריך פטירה', () => expect(validateWidowExtras({ ...base, maritalStatus: 'נשואים', deceasedDate: '' })).toBeNull())
  it('יתומים בלי ילדים נחסמים', () => expect(validateWidowExtras({ ...base, maritalStatus: 'יתום/ה', childrenCount: 0 })).toMatch(/ילד/))
  it('מצב משפחתי לא מוכר נחסם', () => expect(validateWidowExtras({ ...base, maritalStatus: 'רווק' })).toMatch(/מצב משפחתי/))
})

describe('הגשה עבור אחר נחסמת', () => {
  const other: WidowExtras = { ...base, forOther: true, submitter: sub, declaration: true }
  it('נדחית גם עם כל הפרטים תקינים', () => expect(validateWidowExtras(other)).toBe(FOR_OTHER_REJECTED))
  it('נדחית גם בלי פרטי מגיש', () => expect(validateWidowExtras({ ...other, submitter: undefined })).toBe(FOR_OTHER_REJECTED))
  it('הגשה עצמית תקינה', () => expect(validateWidowExtras(base)).toBeNull())
  it('נוסח ההודעה המודגשת מדגיש שרק המבקש עצמו מגיש', () => expect(SELF_ONLY_NOTICE).toMatch(/רק מבקש הסיוע עצמו.*עבור אדם אחר לא יתקבלו כלל/))
  it('ת.ז. מגיש זהה למקבל נחסמת', () => expect(validateSubmitter(sub, '000000018')).toMatch(/שונה/))
  it('קרבה אחר בלי טקסט נחסמת', () => expect(validateSubmitter({ ...sub, relation: 'אחר' }, base.recipientId)).toMatch(/קרבה/))
})

describe('זיהוי: שלושה נתונים נפרדים', () => {
  it('נכד שנמצא דרך הסשן', () => {
    const r = identityRecord(true, true, true)
    expect(r).toEqual({ claimed_descendant: true, match_found: true, match_method: 'session' })
    expect(identityFlag(r)).toBeNull()
  })
  it('נכד שנמצא לפי ת.ז. שהוזנה', () => expect(identityRecord(true, true, false).match_method).toBe('entered_id'))
  it('טען שהוא נכד ולא נמצא: סימון', () => expect(identityFlag(identityRecord(true, false, false))).toBe('claimed_not_found'))
  it('לא נכד ולא נמצא: בלי סימון', () => expect(identityFlag(identityRecord(false, false, false))).toBeNull())
  it('ענה לא ונמצא: סימון', () => expect(identityFlag(identityRecord(false, true, false))).toBe('found_but_denied'))
})

describe('כפילות ועזרים', () => {
  it('מנקה ריקים וכפילויות', () => expect(duplicateKeys('123456782', '123-456-782', '', null, '12')).toEqual(['123456782']))
  it('סוג סיוע לפי מצב', () => {
    expect(widowAidType('יתום/ה')).toBe('orphans')
    expect(widowAidType('אלמנה')).toBe('widow')
  })
  it('מיפוי מצב משפחתי מהכרטיס', () => {
    expect(toWidowMarital('נשוי')).toBe('נשואים')
    expect(toWidowMarital('גרושה')).toBe('גרוש/ה')
    expect(toWidowMarital('אחר')).toBe('')
  })
})
