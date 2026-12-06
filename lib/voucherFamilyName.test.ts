import { describe, expect, it } from 'vitest'
import { voucherFamilyName } from './voucherFamilyName'

describe('voucherFamilyName', () => {
  it('נרשם גבר: משפחה, הבעל ואז האשה', () => {
    expect(voucherFamilyName({ family_name: 'ויסברג', full_name: 'שלמה', spouse_name: 'גיטא רייזל', gender: 'male' }))
      .toBe('משפחת ויסברג שלמה וגיטא רייזל')
  })
  it('נרשמת אשה: הבעל עדיין קודם', () => {
    expect(voucherFamilyName({ family_name: 'ויסברג', full_name: 'גיטא רייזל', spouse_name: 'שלמה', gender: 'female' }))
      .toBe('משפחת ויסברג שלמה וגיטא רייזל')
  })
  it('שם המשפחה שהוצמד לשם בת הזוג מוסר', () => {
    expect(voucherFamilyName({ family_name: 'צוויג', full_name: 'זאב', spouse_name: 'רות צוויג', gender: 'male' }))
      .toBe('משפחת צוויג זאב ורות')
  })
  it('תווי כיווניות וגרש תועה מנוקים', () => {
    expect(voucherFamilyName({ family_name: '‏הרצוג', full_name: "'אליעזר", spouse_name: '‏חנה מרים', gender: 'male' }))
      .toBe('משפחת הרצוג אליעזר וחנה מרים')
  })
  it('בלי בן/בת זוג — הנרשם לבד; בלי כלום — "משפחה"', () => {
    expect(voucherFamilyName({ family_name: 'כהן', full_name: 'משה', spouse_name: null, gender: 'male' })).toBe('משפחת כהן משה')
    expect(voucherFamilyName(null)).toBe('משפחה')
  })
})
