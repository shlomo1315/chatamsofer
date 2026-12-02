import { describe, expect, it } from 'vitest'
import { findConnectCandidates, type CandBen, type CandNode } from './lineageConnectCandidates'

const n = (id: string, name: string, parent_id: string | null, generation: number, status = 'verified'): CandNode =>
  ({ id, name, parent_id, generation, status })
const chainOf = (...names: string[]) => names.map((name, i) => ({ generation: i + 1, name }))
const ben = (id: string, node: string | null, chain: { generation: number; name: string }[], status = 'pending'): CandBen =>
  ({ id, full_name: id, family_name: 'כהן', lineage_node_id: node, lineage_chain: chain, eligibility_status: status })

// root(1) › יצחק(2) › יעקב(3) › [חדש] משה(4)
const tree = [
  n('r', 'החתם סופר', null, 1),
  n('i', 'יצחק כהן', 'r', 2),
  n('j', 'יעקב כהן', 'i', 3),
  n('m', 'משה כהן', 'j', 4),
]
const target = tree[3]
const full = chainOf('החתם סופר', 'יצחק כהן', 'יעקב כהן', 'משה כהן', 'דוד כהן')

describe('findConnectCandidates — מי כתב את השם הזה', () => {
  it('🟢 משפחה שיושבת על האב וכתבה את השם ⇒ ודאי', () => {
    const c = findConnectCandidates(target, tree, [ben('b1', 'j', full)])
    expect(c).toHaveLength(1)
    expect(c[0].tier).toBe('green')
    expect(c[0].below).toBe(1)
  })

  it('🟢 משפחה לא משויכת ⇒ ודאי', () => {
    const c = findConnectCandidates(target, tree, [ben('b1', null, full)])
    expect(c[0].tier).toBe('green')
    expect(c[0].reason).toBe('עדיין לא משויכת לעץ')
  })

  it('🔴 אב שונה בשרשרת ⇒ לא מוצג (אדם אחר באותו שם)', () => {
    const other = chainOf('החתם סופר', 'יצחק כהן', 'שמעון כהן', 'משה כהן')
    expect(findConnectCandidates(target, tree, [ben('b1', null, other)])).toEqual([])
  })

  it('כבר מחובר מתחת לדור ⇒ לא מוצג', () => {
    const nodes = [...tree, n('d', 'דוד כהן', 'm', 5, 'pending')]
    expect(findConnectCandidates(target, nodes, [ben('b1', 'd', full)])).toEqual([])
  })

  it('יושב תחת כפיל של הדור ⇒ לא כאן (עובר באיחוד)', () => {
    const nodes = [...tree, n('m2', 'משה כהן', 'j', 4, 'pending')]
    expect(findConnectCandidates(target, nodes, [ben('b1', 'm2', full)])).toEqual([])
  })

  it('🟡 משויך לענף אחר ⇒ לבדיקה', () => {
    const nodes = [...tree, n('x', 'ענף אחר', 'r', 2)]
    const c = findConnectCandidates(target, nodes, [ben('b1', 'x', full)])
    expect(c[0].tier).toBe('yellow')
  })

  it('🟡 שם האישה נוסף ⇒ לבדיקה', () => {
    const ch = chainOf('החתם סופר', 'יצחק כהן', 'יעקב כהן', 'משה ומרת שרה כהן')
    const c = findConnectCandidates(target, tree, [ben('b1', 'j', ch)])
    expect(c[0]?.tier).toBe('yellow')
  })

  it('משפחה שנדחתה ⇒ לא מוצגת', () => {
    expect(findConnectCandidates(target, tree, [ben('b1', 'j', full, 'rejected')])).toEqual([])
  })
})
