import { describe, expect, it } from 'vitest'
import { cityFromList, closestCities, uniqueCities } from './cities'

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

describe('זיהוי עיר בטלפון', () => {
  const list = ['בני ברק', 'ברק', 'בני דרום', 'ירושלים', 'בית שמש', 'אלעד', 'מודיעין עילית', 'מודיעין-מכבים-רעות', 'ביתר עילית', 'תל אביב - יפו', 'כפר חב"ד', 'קרית גת']
  it.each([
    ['בני ברג', 'בני ברק'], ['אני גר בבני ברק.', 'בני ברק'], ['בירושלים', 'ירושלים'], ['קריית ספר', 'מודיעין עילית'],
    ['ביתר', 'ביתר עילית'], ['אל עד', 'אלעד'], ['תל אביב', 'תל אביב - יפו'], ['כפר חבד', 'כפר חב"ד'], ['קרית גט', 'קרית גת'],
  ])('%s → %s', (said, city) => {
    expect(closestCities(said, list)).toMatchObject({ sure: true, names: expect.arrayContaining([city]) })
    expect(closestCities(said, list).names[0]).toBe(city)
  })
  it('לא ברור: תמיד יש הצעות, וכולן מהרשימה', () => {
    const r = closestCities('מודיעין', list)
    expect(r.sure).toBe(false)
    expect(r.names).toEqual(expect.arrayContaining(['מודיעין עילית', 'מודיעין-מכבים-רעות']))
    for (const n of closestCities('שלום רב לכולם', list).names) expect(list).toContain(n)
  })
  it('בלי דיבור אין הצעות', () => expect(closestCities('', list)).toEqual({ names: [], sure: false }))
})
