import { describe, expect, it } from 'vitest'
import { descendantWho, type DescendantRow } from './descendant'

const row = (o: Partial<DescendantRow>): DescendantRow => ({
  id_number: '000000018', spouse_id_number: '000000026', full_name: 'דוד יונה', family_name: 'נויהויז', spouse_name: 'שרה', gender: 'male', ...o,
})

describe('הצעת השם ממאגר הצאצאים', () => {
  it('הצאצא עצמו: "הרב" + שם פרטי + משפחה', () => {
    expect(descendantWho(row({}), '18')).toEqual({ who: 'הרב דוד יונה נויהויז', name: 'דוד יונה נויהויז' })
  })
  it('בת הזוג (לפי spouse_id_number): "מרת" + שמה + משפחה', () => {
    expect(descendantWho(row({}), '000000026')).toEqual({ who: 'מרת שרה נויהויז', name: 'שרה נויהויז' })
  })
  it('צאצאית: "מרת"', () => {
    expect(descendantWho(row({ gender: 'female', full_name: 'רחל' }), '000000018')?.who).toBe('מרת רחל נויהויז')
  })
  it('שם המשפחה כבר בתוך השם — לא מוכפל; בלי מגדר — בלי תואר', () => {
    expect(descendantWho(row({ full_name: 'דוד נויהויז', gender: null }), '000000018')?.who).toBe('דוד נויהויז')
  })
  it('אין שם — אין הצעה', () => {
    expect(descendantWho(row({ full_name: '' }), '000000018')).toBeNull()
  })
})
