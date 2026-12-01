import { describe, expect, it } from 'vitest'
import { cleanRootIds, filterRows, planBulkRejection, rangeIds, treeOrder } from './lineageBulkReject'
import type { NewTreeNode } from './lineageNewTree'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const node = (id: string, parent: string | null, generation: number, status = 'pending', name = `שם ${id}`): NewTreeNode => ({
  id, name, parent_id: parent, generation, status,
  relation: null, approved_at: null, approved_by: null, approval_source: null, approval_note: null,
})

// שורש ← א ← (א1 ← א2), ב ← ב1, ג (נדחה כבר) ← ג1
const tree = (): NewTreeNode[] => [
  node('r', null, 1, 'verified'),
  node('a', 'r', 2), node('a1', 'a', 3), node('a2', 'a1', 4),
  node('b', 'r', 2, 'verified'), node('b1', 'b', 3),
  node('c', 'r', 2, 'rejected'), node('c1', 'c', 3, 'rejected'),
]

describe('דחייה מרוכזת: חישוב מה יושפע', () => {
  it('מכסה כמה משפחות וכל צאצאיהן, וסופר משפחות ודורות', () => {
    const p = planBulkRejection(tree(), ['a', 'b'])
    expect(new Set(p.ids)).toEqual(new Set(['a', 'a1', 'a2', 'b', 'b1']))
    expect(p.families).toBe(2)
    expect(p.levels).toBe(3)
  })

  it('בחירת הורה וצאצא יחד נספרת כמשפחה אחת, בלי כפילות', () => {
    const p = planBulkRejection(tree(), ['a', 'a1'])
    expect(p.ids.sort()).toEqual(['a', 'a1', 'a2'])
    expect(p.families).toBe(1)
  })

  it('מי שכבר נדחה לא נספר, ובחירה של נדחים בלבד נותנת ריק', () => {
    expect(planBulkRejection(tree(), ['c']).ids).toEqual([])
    expect(planBulkRejection(tree(), ['c', 'b']).ids.sort()).toEqual(['b', 'b1'])
  })

  it('דחייה גוברת גם על מאושר, והשורש המאושר לא נוגע כשלא נבחר', () => {
    const ids = planBulkRejection(tree(), ['b']).ids
    expect(ids).toContain('b')
    expect(ids).not.toContain('r')
  })
})

describe('בחירה: סדר העץ, סינון וטווח', () => {
  const rows = () => treeOrder(tree().map(n => ({ ...n, name: n.id })))

  it('סדר העץ שומר משפחה ברצף: אב ואחריו כל ענפו', () => {
    expect(rows().map(n => n.id)).toEqual(['r', 'a', 'a1', 'a2', 'b', 'b1', 'c', 'c1'])
  })

  it('מסנן לפי דור, שם וסטטוס', () => {
    const o = rows()
    expect(filterRows(o, { generation: 2, q: '', status: 'all' }).map(n => n.id)).toEqual(['a', 'b', 'c'])
    expect(filterRows(o, { generation: null, q: 'a', status: 'all' }).map(n => n.id)).toEqual(['a', 'a1', 'a2'])
    expect(filterRows(o, { generation: 2, q: '', status: 'pending' }).map(n => n.id)).toEqual(['a'])
    expect(filterRows(o, { generation: null, q: '', status: 'rejected' }).map(n => n.id)).toEqual(['c', 'c1'])
  })

  it('טווח "מ-X עד Y": כולל קצוות, בכל סדר, ונחתך לגבולות', () => {
    const o = filterRows(rows(), { generation: 2, q: '', status: 'all' })
    expect(rangeIds(o, 1, 2)).toEqual(['a', 'b'])
    expect(rangeIds(o, 3, 2)).toEqual(['b', 'c'])
    expect(rangeIds(o, 0, 99)).toEqual(['a', 'b', 'c'])
    expect(rangeIds(o, NaN, 2)).toEqual([])
    expect(rangeIds([], 1, 2)).toEqual([])
  })
})

describe('אימות קלט בשרת', () => {
  it('מקבל רשימת מזהים תקינה בלי כפילויות', () => {
    expect(cleanRootIds([U(1), U(2), U(1)])).toEqual([U(1), U(2)])
  })
  it('דוחה ריק, לא-מערך, מזהה לא תקין וכמות גדולה מדי', () => {
    expect(cleanRootIds([])).toBeNull()
    expect(cleanRootIds('x')).toBeNull()
    expect(cleanRootIds([U(1), "1' or 1=1"])).toBeNull()
    expect(cleanRootIds(Array.from({ length: 5001 }, (_, i) => U(i)))).toBeNull()
  })
})
