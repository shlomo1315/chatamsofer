import { describe, it, expect } from 'vitest'
import { hasSpouseName, addsSpouseOnly, spouseGaps, gensText, isWomanOnlyName } from './lineageSpouse'

describe('hasSpouseName', () => {
  it('מזהה "ומרת" ו-"ו<שם>" באמצע', () => {
    expect(hasSpouseName('רבי משה ומרת שרה כהן')).toBe(true)
    expect(hasSpouseName('שלמה ושרה ניימאן')).toBe(true)
    expect(hasSpouseName('רבי משה כהן')).toBe(false)
    expect(hasSpouseName('ישראל ויסברג')).toBe(false)       // שם משפחה בו' — לא בן זוג
    expect(hasSpouseName('רבי זאב וולף כהן')).toBe(false)    // וו — לא ו' חיבור
  })
})

describe('addsSpouseOnly — הוספת שם בן/בת זוג בלבד', () => {
  it('הוספה מותרת, גם עם שם משפחה בסוף', () => {
    expect(addsSpouseOnly('רבי משה כהן', 'רבי משה ומרת שרה כהן')).toBe(true)
    expect(addsSpouseOnly('משה כהן', 'משה ושרה כהן')).toBe(true)
    expect(addsSpouseOnly('רבי משה', 'רבי משה ומרת שרה כהן')).toBe(true)
  })
  it('שינוי שם הבעל, החלפת אישה קיימת או אותו שם — לא', () => {
    expect(addsSpouseOnly('רבי משה כהן', 'רבי אהרן ומרת שרה כהן')).toBe(false)
    expect(addsSpouseOnly('רבי משה ומרת שרה כהן', 'רבי משה ומרת רחל כהן')).toBe(false)
    expect(addsSpouseOnly('רבי משה כהן', 'רבי משה כהן')).toBe(false)
    expect(addsSpouseOnly('רבי משה כהן', 'רבי משה ומרת שרה לוי שטרן')).toBe(false)
  })
  it('צומת של אשה — אין בן זוג להוסיף (20.12, "מרת גיטל קורניצר / שפיצר ומרת גיטל")', () => {
    expect(addsSpouseOnly('מרת גיטל קורניצר / שפיצר', 'מרת גיטל קורניצר / שפיצר ומרת גיטל')).toBe(false)
    expect(addsSpouseOnly('הרבנית שרה כהן', 'הרבנית שרה ומרת רחל כהן')).toBe(false)
  })
  it('צומת של אשה לא נדרש להשלמת בן זוג', () => {
    const c = [1, 2, 3, 4].map(g => ({ generation: g, name: g === 2 ? 'מרת גיטל קורניצר / שפיצר' : `רבי דור${g} כהן` }))
    expect(spouseGaps(c)).toEqual({ required: [3], nudge: [] })
    expect(isWomanOnlyName('מרת שמחה אשת רבי משה טוביה לעהמאן')).toBe(true)
    expect(isWomanOnlyName('רבי משה כהן')).toBe(false)
  })
})

describe('spouseGaps — ההורים והסבים חובה, השאר תזכורת, ירוק לא נבדק', () => {
  const chain = [1, 2, 3, 4, 5, 6, 7, 8].map(g => ({ generation: g, name: `רבי דור${g} כהן` }))
  it('נרשם בדור 8: 7 ו-6 חובה, 2–5 תזכורת', () => {
    expect(spouseGaps(chain)).toEqual({ required: [7, 6], nudge: [5, 4, 3, 2] })
  })
  it('דורות ירוקים ודורות עם בן זוג — לא', () => {
    const c = chain.map(g => g.generation === 7 ? { ...g, name: 'רבי דור7 ומרת שרה כהן' } : g)
    expect(spouseGaps(c, { 6: 'green', 2: 'green', 3: 'green', 4: 'green', 5: 'green' })).toEqual({ required: [], nudge: [] })
  })
  it('נוסח', () => {
    expect(gensText([7])).toBe('דור 7')
    expect(gensText([7, 6])).toBe('דור 7 ובדור 6')
  })
})

describe('matchChild — השלמת אישה בניסוח "ו<שם>" מתאימה לצומת הקיים', async () => {
  const { matchChild } = await import('./lineageChainDiff')
  it('לא יוצר כפילות', () => {
    const sib = [{ name: 'רבי משה כהן' }, { name: 'רבי אהרן כהן' }]
    expect(matchChild(sib, 'משה ושרה כהן').node).toEqual({ name: 'רבי משה כהן' })
    expect(matchChild(sib, 'רבי משה ומרת שרה כהן').node).toEqual({ name: 'רבי משה כהן' })
  })
})
