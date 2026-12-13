// 🔴 (13.12) הכללים של המערכת האחידה: אישור כלפי מעלה בלבד, דור שנפסל חוסם,
// אב מחוץ לקובץ המאושר דורש מנהל, הקובץ עוקב אחרי שינוי שם/מיזוג, ו"לא כפול"
// מכובד בכל מסלולי המיזוג.
import { describe, expect, it } from 'vitest'
import { blockOf, planUnifiedApproval } from './lineageApproveUnified'
import { planRefFollow, snapshotFrom } from './lineageAfterChange'
import { splitByNotDup, hasNotDupPair } from './lineageNotDup'
import { pairKey } from './lineageDupGroups'
import { findSafeMergeGroups } from './safeMergeGroups'
import type { SmartNode } from './lineageSmartApprove'
import type { RefRowLite } from './lineageApprovedTree'

const n = (id: string, name: string, parent_id: string | null, generation: number, status = 'pending'): SmartNode =>
  ({ id, name, parent_id, generation, status, relation: 'בן' })

// שרשרת מהחתם סופר עד דור 10. דור 2 מאושר ובקובץ; דורות 3 ומטה ממתינים.
function chain(opts: { g3Status?: string; g3InRef?: boolean } = {}) {
  const nodes: SmartNode[] = [
    n('g1', 'רבי משה סופר', null, 1, 'verified'),
    n('g2', 'רבי אברהם שמואל בנימין סופר', 'g1', 2, 'verified'),
    n('g3', 'רבי שמעון סופר', 'g2', 3, opts.g3Status ?? 'pending'),
    n('g4', 'רבי עקיבא סופר', 'g3', 4),
    n('g5', 'רבי יוסף נפתלי סופר', 'g4', 5),
  ]
  for (let g = 6; g <= 10; g++) nodes.push(n(`g${g}`, `רבי פלוני דור ${g} שטרן`, `g${g - 1}`, g))
  nodes.push(n('g11', 'רבי בן הנבחר שטרן', 'g10', 11))
  const refs: RefRowLite[] = [{ key: 'r2', name: 'רבי אברהם שמואל בנימין סופר', generation: 2, parent_key: null }]
  if (opts.g3InRef) {
    refs.push({ key: 'r3', name: 'רבי שמעון סופר', generation: 3, parent_key: 'r2' })
    refs.push({ key: 'r4', name: 'רבי עקיבא סופר', generation: 4, parent_key: 'r3' })
    refs.push({ key: 'r5', name: 'רבי יוסף נפתלי סופר', generation: 5, parent_key: 'r4' })
  }
  return { nodes, refs }
}

describe('planUnifiedApproval — אישור כלפי מעלה בלבד', () => {
  it('אישור דור 10 מאשר אותו ואת כל מי שמעליו עד המאושר הראשון, ולא את מי שמתחתיו', () => {
    const { nodes, refs } = chain({ g3InRef: true })
    const p = planUnifiedApproval(nodes, refs, 'g10', new Set())
    expect(p.steps.map(s => s.id)).toEqual(['g3', 'g4', 'g5', 'g6', 'g7', 'g8', 'g9', 'g10'])
    expect(p.steps.some(s => s.id === 'g11')).toBe(false)
    expect(p.outside).toEqual([])
    expect(blockOf(p, {})).toBeNull()
  })

  it('אישור דור 5 לא נוגע בדורות 6 ומטה', () => {
    const { nodes, refs } = chain({ g3InRef: true })
    const p = planUnifiedApproval(nodes, refs, 'g5', new Set())
    expect(p.steps.map(s => s.id)).toEqual(['g3', 'g4', 'g5'])
  })

  it('אבות בדורות 2–5 שלא בקובץ המאושר → עוצר; רק מנהל בסימון מפורש', () => {
    const { nodes, refs } = chain()
    const p = planUnifiedApproval(nodes, refs, 'g10', new Set())
    expect(p.outside.map(o => o.id)).toEqual(['g3', 'g4', 'g5'])
    expect(p.steps.filter(s => s.outsideRef).map(s => s.generation)).toEqual([3, 4, 5])
    expect(blockOf(p, {})).toBe('outside_ref')
    expect(blockOf(p, { confirmOutside: true })).toBe('outside_ref') // לא מנהל
    expect(blockOf(p, { isAdmin: true })).toBe('outside_ref')        // מנהל בלי סימון
    expect(blockOf(p, { isAdmin: true, confirmOutside: true })).toBeNull()
  })

  it('הנרשם עצמו בדורות 2–5 אינו "מחוץ לקובץ" — הלחיצה היא האישור המפורש', () => {
    const { nodes, refs } = chain()
    const p = planUnifiedApproval(nodes, refs, 'g3', new Set())
    expect(p.steps.map(s => s.id)).toEqual(['g3'])
    expect(p.outside).toEqual([])
  })

  it('דור שנפסל בשרשרת חוסם את האישור', () => {
    const { nodes, refs } = chain({ g3Status: 'rejected', g3InRef: true })
    const p = planUnifiedApproval(nodes, refs, 'g10', new Set())
    expect(p.rejected.map(r => r.id)).toEqual(['g3'])
    expect(blockOf(p, { isAdmin: true, confirmOutside: true })).toBe('rejected')
  })

  it('(13.12) מאושר בעץ אבל חסר בקובץ → לא "כבר מאושר": נכנס לקובץ, ואב מחוץ לקובץ דורש מנהל', () => {
    const { nodes, refs } = chain()
    const all = nodes.map(x => ({ ...x, status: 'verified' }))
    const p = planUnifiedApproval(all, refs, 'g10', new Set())
    expect(p.steps).toEqual([])
    expect(p.refMissing.map(m => m.id)).toEqual(['g3', 'g4', 'g5'])
    expect(p.outside.map(o => o.id)).toEqual(['g3', 'g4', 'g5'])
    expect(p.alreadyApproved).toBe(false)
    expect(blockOf(p, { isAdmin: true, confirmOutside: true })).toBeNull()
    // הנבחר עצמו בדור 4: הוא נכנס לקובץ בלי סימון; אביו (דור 3) — מנהל.
    const q = planUnifiedApproval(all, refs, 'g4', new Set())
    expect(q.refMissing.map(m => [m.id, m.isSelf])).toEqual([['g3', false], ['g4', true]])
    expect(q.outside.map(o => o.id)).toEqual(['g3'])
  })

  it('הכול כבר מאושר → alreadyApproved', () => {
    const { nodes, refs } = chain({ g3InRef: true })
    const all = nodes.map(x => ({ ...x, status: 'verified' }))
    expect(planUnifiedApproval(all, refs, 'g10', new Set()).alreadyApproved).toBe(true)
  })
})

describe('planRefFollow — הקובץ המאושר עוקב אחרי העץ', () => {
  const base = () => {
    const nodes = [
      { id: 'g1', name: 'רבי משה סופר', parent_id: null, generation: 1, status: 'verified' },
      { id: 'g2', name: 'רבי אברהם שמואל בנימין סופר', parent_id: 'g1', generation: 2, status: 'verified' },
      { id: 'g3', name: 'רבי שמעון סופר', parent_id: 'g2', generation: 3, status: 'verified' },
    ]
    const refs: RefRowLite[] = [
      { key: 'r2', name: 'רבי אברהם שמואל בנימין סופר', generation: 2, parent_key: null },
      { key: 'r3', name: 'רבי שמעון סופר', generation: 3, parent_key: 'r2' },
    ]
    return { nodes, refs }
  }

  it('צומת מהקובץ ששמו שונה בעריכה — שורת הקובץ עוברת לשם החדש', () => {
    const { nodes, refs } = base()
    const snap = snapshotFrom(nodes, refs)
    expect(snap.get('g3')).toBe('r3')
    const after = nodes.map(x => (x.id === 'g3' ? { ...x, name: 'רבי מאיר הלוי קליין' } : x))
    const u = planRefFollow(snap, after, refs)
    expect(u).toEqual([{ key: 'r3', name: 'רבי מאיר הלוי קליין', parent_key: 'r2', nodeId: 'g3', prevName: 'רבי שמעון סופר' }])
  })

  it('צומת מהקובץ שנבלע במיזוג בצומת בשם אחר — השורה עוברת לשורד', () => {
    const { nodes, refs } = base()
    const snap = snapshotFrom(nodes, refs)
    const after = [...nodes.filter(x => x.id !== 'g3'), { id: 'g3b', name: 'רבי מאיר הלוי קליין', parent_id: 'g2', generation: 3, status: 'verified' }]
    const u = planRefFollow(snap, after, refs, { g3: 'g3b' })
    expect(u.map(x => [x.key, x.nodeId, x.name])).toEqual([['r3', 'g3b', 'רבי מאיר הלוי קליין']])
  })

  it('בלי שינוי — אין עדכון', () => {
    const { nodes, refs } = base()
    expect(planRefFollow(snapshotFrom(nodes, refs), nodes, refs)).toEqual([])
  })
})

describe('"לא כפול" — אחיד בכל מסלולי המיזוג', () => {
  it('קבוצה מתפרקת כך שזוג שהוכרע "לא כפול" לא נשאר יחד', () => {
    const g = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(splitByNotDup([g], new Set([pairKey('a', 'b')]))).toEqual([[{ id: 'a' }, { id: 'c' }]])
    expect(splitByNotDup([g], new Set([pairKey('a', 'b'), pairKey('a', 'c'), pairKey('b', 'c')]))).toEqual([])
    expect(hasNotDupPair(['a', 'b', 'c'], new Set([pairKey('c', 'b')]))).toBe(true)
  })

  it('המיזוג הבטוח והמדורג (findSafeMergeGroups) מכבדים את ההכרעה', () => {
    const nodes = [
      { id: 'p', name: 'רבי אב', parent_id: null, generation: 5, status: 'verified' },
      { id: 'x', name: 'רבי יוסף כהן', parent_id: 'p', generation: 6, status: 'pending' },
      { id: 'y', name: 'רבי יוסף כהן', parent_id: 'p', generation: 6, status: 'pending' },
    ]
    expect(findSafeMergeGroups(nodes)).toHaveLength(1)
    expect(findSafeMergeGroups(nodes, new Set([pairKey('x', 'y')]))).toHaveLength(0)
  })
})
