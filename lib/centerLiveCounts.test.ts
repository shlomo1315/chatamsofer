import { describe, it, expect } from 'vitest'
import { centerCountsFrom, centerCountsFromRows } from './centerLiveCounts'

const centers = [
  { id: 'a', city: 'בני ברק', name: 'חזון איש' },
  { id: 'b', city: 'אלעד', name: 'אלעד' },
  { id: 'c', city: 'ירושלים', name: 'גאולה' },
]

describe('centerCountsFrom — הספירה מהשרת', () => {
  it('ממיין מהגדול לקטן, מדלג על אפסים וסוכם את מי שבחרו', () => {
    const r = centerCountsFrom(centers, { a: 120, b: 3400, c: 0 })
    expect(r.chosen).toBe(3520)
    expect(r.list).toEqual([['אלעד', 3400], ['בני ברק · חזון איש', 120]])
  })

  it('מוקד שאינו ברשימה נספר כ"מוקד לא ידוע" ולא נעלם מהסכום', () => {
    const r = centerCountsFrom(centers, { zzz: 5 })
    expect(r).toEqual({ list: [['מוקד לא ידוע', 5]], chosen: 5 })
  })

  it('נותן את אותם שמות ומספרים כמו השורות המלאות', () => {
    const rows = [
      ...Array.from({ length: 4 }, () => ({ center_id: 'a', center_name: 'בני ברק · חזון איש' })),
      ...Array.from({ length: 2 }, () => ({ center_id: 'b', center_name: 'אלעד' })),
      { center_id: null, center_name: null },
    ]
    expect(centerCountsFrom(centers, { a: 4, b: 2 })).toEqual(centerCountsFromRows(rows))
  })
})
