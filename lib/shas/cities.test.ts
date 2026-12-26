import { describe, expect, it } from 'vitest'
import { cityFromList, uniqueCities } from './cities'

const RAW = ['כפר חבד', 'כפר חב"ד', 'כנרת )קבוצה(', 'כנרת (קבוצה)', 'כנרת (מושבה)', 'בני ברק', 'קרית גת', 'תל אביב - יפו', 'אשדות יעקב  )איחוד(', 'אשדות יעקב (איחוד)']

describe('רשימת הערים של חלוקת הש"ס', () => {
  it('כל יישוב פעם אחת, באותו איות בכל סדר של הרשימה', () => {
    const want = ['אשדות יעקב (איחוד)', 'בני ברק', 'כנרת (מושבה)', 'כנרת (קבוצה)', 'כפר חב"ד', 'קרית גת', 'תל אביב - יפו']
    expect([...uniqueCities(RAW)].sort()).toEqual([...want].sort())
    expect(uniqueCities([...RAW].reverse())).toEqual(uniqueCities(RAW))
  })

  it('איות שונה מתורגם לשם שברשימה, ועיר שאינה ברשימה נדחית', () => {
    const list = uniqueCities(RAW)
    expect(cityFromList(' בני  ברק ', list)).toBe('בני ברק')
    expect(cityFromList('כפר חבד', list)).toBe('כפר חב"ד')
    expect(cityFromList('קריית גת', list)).toBe('קרית גת')
    expect(cityFromList('תל אביב-יפו', list)).toBe('תל אביב - יפו')
    expect(cityFromList('ב"ב', list)).toBe('')
    expect(cityFromList('', list)).toBe('')
  })
})
