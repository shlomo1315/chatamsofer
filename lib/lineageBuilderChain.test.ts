import { describe, it, expect } from 'vitest'
import { chainFromBuilder, prefillForBuilder } from './lineageBuilderChain'
import { displayChain } from './lineageDisplayChain'

const base = { valid: true, selfRelation: 'son' as const, selfIsExisting: false }

describe('chainFromBuilder', () => {
  it('מוסיף שורש בהתחלה והנמען בסוף', () => {
    const r = chainFromBuilder({ ...base, ancestors: [{ name: 'א', relation: 'son' }, { name: 'ב', relation: 'son_in_law' }] }, 'ג')
    expect(r).toEqual([
      { generation: 1, name: 'רבינו החתם סופר', relation: null },
      { generation: 2, name: 'א', relation: 'son' },
      { generation: 3, name: 'ב', relation: 'son_in_law' },
      { generation: 4, name: 'ג', relation: 'son' },
    ])
  })
  it('לא מוסיף את הנמען פעם שנייה כשהוא כבר קיים בעץ', () => {
    const r = chainFromBuilder({ ...base, selfIsExisting: true, ancestors: [{ name: 'א', relation: 'son' }, { name: 'ג', relation: null }] }, 'ג')
    expect(r?.map(s => s.name)).toEqual(['רבינו החתם סופר', 'א', 'ג'])
  })
  it('בורר לא תקין או ריק לא נשמר', () => {
    expect(chainFromBuilder({ ...base, valid: false, ancestors: [{ name: 'א', relation: 'son' }] }, 'ג')).toBeNull()
    expect(chainFromBuilder({ ...base, ancestors: [] }, 'ג')).toBeNull()
    expect(chainFromBuilder({ ...base, ancestors: [{ name: 'א', relation: 'son' }] }, '  ')).toBeNull()
  })
})

describe('prefillForBuilder', () => {
  it('מסיר את הנמען האחרון', () => {
    expect(prefillForBuilder([{ name: 'שורש' }, { name: 'א' }, { name: 'נמען' }]).map(c => c.name)).toEqual(['שורש', 'א'])
  })
  it('שרשרת קצרה מחזירה ריק', () => {
    expect(prefillForBuilder([{ name: 'נמען' }])).toEqual([])
    expect(prefillForBuilder([])).toEqual([])
  })
})

// 🔴 המסלול המלא של "תיקון סדר הדורות" באזור האישי ובכרטיס הבדיקה:
// שרשרת שמורה → displayChain → prefillForBuilder → הבורר → chainFromBuilder.
// לפני התיקון הבורר קיבל את כל השרשרת כולל הנרשם, והנרשם נוסף שוב בסוף — פעמיים ודור אחד למטה.
describe('תיקון סדר הדורות: הנרשם לא מוכפל', () => {
  const saved = [
    { generation: 3, name: 'ב', relation: 'son' as const },
    { generation: 1, name: 'רבינו החתם סופר', relation: null },
    { generation: 4, name: 'נמען', relation: 'son' as const },
    { generation: 2, name: 'א', relation: 'son_in_law' as const },
    { generation: 2, name: '  ', relation: null },
  ]

  it('לבורר נטענים רק האבות, ממוינים, בלי הנרשם ובלי שורות ריקות', () => {
    const prefill = prefillForBuilder(displayChain(saved, null))
    expect(prefill.map(c => c.name)).toEqual(['רבינו החתם סופר', 'א', 'ב'])
  })

  it('שמירה אחרי "זה אני" מחזירה את אותה שרשרת, בלי כפילות ובלי הזזת דור', () => {
    const prefill = prefillForBuilder(displayChain(saved, null))
    // הבורר מדלג על השורש, ו"זה אני" מוסיף את הנרשם כצומת האחרון באבות
    const ancestors = [...prefill.slice(1).map(c => ({ name: c.name, relation: c.relation })), { name: 'נמען', relation: 'son' as const }]
    const r = chainFromBuilder({ ...base, selfIsExisting: true, ancestors }, 'נמען')
    expect(r?.map(s => `${s.generation}:${s.name}`)).toEqual(['1:רבינו החתם סופר', '2:א', '3:ב', '4:נמען'])
  })

  it('נרשם חדש בעץ נוסף פעם אחת בסוף', () => {
    const prefill = prefillForBuilder(displayChain(saved, null))
    const ancestors = prefill.slice(1).map(c => ({ name: c.name, relation: c.relation }))
    const r = chainFromBuilder({ ...base, ancestors }, 'נמען')
    expect(r?.filter(s => s.name === 'נמען')).toHaveLength(1)
    expect(r?.at(-1)).toEqual({ generation: 4, name: 'נמען', relation: 'son' })
  })
})
