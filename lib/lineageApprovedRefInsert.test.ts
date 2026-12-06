import { describe, expect, it } from 'vitest'
import { planApprovedRefInsert, planRefKeyRemoval, verifiedChainForRef, type RefNodeRow } from './lineageApprovedRefInsert'
import { computeApproved, type RefRowLite } from './lineageApprovedTree'

// עץ: שורש (1) ← רבי שמעון סופר (2, בקובץ) ← רבי עקיבא קורניצער (3, לא בקובץ) ← בן (4)
const nodes: RefNodeRow[] = [
  { id: 'r', name: 'רבינו החתם סופר', generation: 1, parent_id: null, status: 'verified' },
  { id: 's', name: 'רבי שמעון סופר', generation: 2, parent_id: 'r', status: 'verified' },
  { id: 'a', name: 'רבי עקיבא קורניצער', generation: 3, parent_id: 's', status: 'verified' },
  { id: 'b', name: 'רבי משה קורניצער', generation: 4, parent_id: 'a', status: 'verified' },
  { id: 'x', name: 'רבי יוסף פלוני', generation: 3, parent_id: 'p', status: 'verified' },
  { id: 'p', name: 'רבי אברהם אלמוני', generation: 2, parent_id: 'r', status: 'pending' },
]
const refs: RefRowLite[] = [{ key: 'file:s', name: 'רבי שמעון סופר', generation: 2, parent_key: null }]

describe('planApprovedRefInsert', () => {
  it('מכניס אב לפני ילד, עם parent_key של שורת האב, גם כשהסדר בקלט הפוך', () => {
    const tree = computeApproved(nodes, refs)
    const plan = planApprovedRefInsert(['b', 'a'], tree, refs)
    expect(plan.rows).toEqual([
      { key: 'tree:a', name: 'רבי עקיבא קורניצער', generation: 3, parent_key: 'file:s' },
      { key: 'tree:b', name: 'רבי משה קורניצער', generation: 4, parent_key: 'tree:a' },
    ])
    expect(plan.skipped).toEqual([])
  })

  it('מדלג (לא נכשל) כשהאב אינו בקובץ, ועל מי שכבר בקובץ', () => {
    const tree = computeApproved(nodes, refs)
    const plan = planApprovedRefInsert(['x', 's', 'nope'], tree, refs)
    expect(plan.rows).toEqual([])
    expect(plan.skipped).toEqual([
      { id: 's', reason: 'כבר מאושר' },
      { id: 'x', reason: 'האב עדיין לא מאושר' },
      { id: 'nope', reason: 'לא נמצא' },
    ])
  })

  it('לא משנה את העץ שהתקבל', () => {
    const tree = computeApproved(nodes, refs)
    planApprovedRefInsert(['a'], tree, refs)
    expect(tree.find(n => n.id === 'a')!.ok).toBe(false)
  })
})

describe('verifiedChainForRef', () => {
  it('מחזיר את הצומת ואבותיו המאושרים בדורות 2–5 בלבד, מלמעלה למטה', () => {
    const deep: RefNodeRow[] = [...nodes,
      { id: 'c', name: 'ג', generation: 5, parent_id: 'b', status: 'verified' },
      { id: 'd', name: 'ד', generation: 6, parent_id: 'c', status: 'verified' }]
    expect(verifiedChainForRef(deep, 'd')).toEqual(['s', 'a', 'b', 'c'])
  })
  it('צומת ממתין בשרשרת לא נכלל', () => {
    expect(verifiedChainForRef(nodes, 'x')).toEqual(['x'])
  })
})

describe('planRefKeyRemoval', () => {
  it('מוחק רק מפתחות tree:', () => {
    expect(planRefKeyRemoval(['tree:a', 'file:s'], [])).toEqual({ remove: ['tree:a'], kept: ['file:s'] })
  })
  it('שורה שנתלה תחתיה ילד מבחוץ נשארת, וכך גם אביה', () => {
    const r = planRefKeyRemoval(['tree:a', 'tree:b'], [
      { key: 'tree:b', parent_key: 'tree:a' },
      { key: 'tree:other', parent_key: 'tree:b' },
    ])
    expect(r).toEqual({ remove: [], kept: ['tree:a', 'tree:b'] })
  })
  it('ילד שנמחק יחד עם האב אינו מונע מחיקה', () => {
    const r = planRefKeyRemoval(['tree:a', 'tree:b'], [{ key: 'tree:b', parent_key: 'tree:a' }])
    expect(r.remove.sort()).toEqual(['tree:a', 'tree:b'])
  })
})
