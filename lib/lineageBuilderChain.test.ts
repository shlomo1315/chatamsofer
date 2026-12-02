import { describe, it, expect } from 'vitest'
import { chainFromBuilder, prefillForBuilder } from './lineageBuilderChain'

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
