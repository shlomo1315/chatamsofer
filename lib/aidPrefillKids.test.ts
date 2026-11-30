import { describe, it, expect } from 'vitest'
import { kidsFromCard } from './aidPrefillKids'

describe('kidsFromCard', () => {
  it('נכד מזוהה עם ילדים בכרטיס מקבל אותם מוכנים', () => {
    const kids = kidsFromCard([
      { name: 'משה', id_number: '123456782', gender: 'M', birth_date: '2015-03-04T00:00:00Z' },
      { name: 'שרה', id_number: null, gender: 'F', birth_date: null, marital_status: 'נשוי' },
    ])
    expect(kids).toEqual([
      { name: 'משה', id: '123456782', birth: '2015-03-04', status: 'בבית' },
      { name: 'שרה', id: '', birth: '', status: 'נשוי' },
    ])
  })

  it('מדלג על ילד ממתין לאישור לידה ועל שם ריק', () => {
    const kids = kidsFromCard([
      { name: 'דוד', id_number: null, gender: null, birth_date: null, birth_status: 'pending' },
      { name: ' ', id_number: null, gender: null, birth_date: null },
    ])
    expect(kids).toEqual([])
  })

  it('בלי ילדים בכרטיס מחזיר רשימה ריקה', () => {
    expect(kidsFromCard(undefined)).toEqual([])
    expect(kidsFromCard(null)).toEqual([])
  })
})
