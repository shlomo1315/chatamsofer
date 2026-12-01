import { describe, expect, it } from 'vitest'
import {
  ACTION_APPROVED, ACTION_UNDONE, UNDO_WINDOW_MS, batchNote, buildLog, checkUndo, descendantCount,
  generationStats, isBlocked, parseBatchNote, planNewTreeApproval, shortName, type NewTreeNode,
} from './lineageNewTree'

const node = (id: string, parent: string | null, generation: number, status: string, extra: Partial<NewTreeNode> = {}): NewTreeNode => ({
  id, name: `שם ${id}`, parent_id: parent, generation, status,
  relation: null, approved_at: null, approved_by: null, approval_source: null, approval_note: null, ...extra,
})

// שורש מאומת ← א (ממתין) ← ב (ממתין) ← ג (ממתין) ← ילד1, ילד2 ; וגם ד (אח של א)
const tree = (): NewTreeNode[] => [
  node('r', null, 1, 'verified'),
  node('a', 'r', 2, 'pending'),
  node('b', 'a', 3, 'pending'),
  node('c', 'b', 4, 'pending'),
  node('k1', 'c', 5, 'pending'),
  node('k2', 'c', 5, 'pending'),
  node('d', 'r', 2, 'pending'),
]

describe('האישור עולה למעלה ולא יורד', () => {
  it('מאשר את האדם ואת אבותיו הממתינים בלבד, בלי אף צאצא', () => {
    const nodes = tree()
    const plan = planNewTreeApproval(nodes, 'c')
    const ids = plan.steps.map(s => s.id)
    expect(ids).toEqual(['a', 'b', 'c'])
    expect(ids).not.toContain('k1')
    expect(ids).not.toContain('k2')
    expect(ids).not.toContain('d')
  })

  it('החלת הצעדים על העץ לא משנה את הילדים', () => {
    const nodes = tree()
    const before = JSON.stringify(nodes.filter(n => n.parent_id === 'c'))
    const ids = new Set(planNewTreeApproval(nodes, 'c').steps.map(s => s.id))
    const after = nodes.map(n => (ids.has(n.id) ? { ...n, status: 'verified' } : n))
    expect(JSON.stringify(after.filter(n => n.parent_id === 'c'))).toBe(before)
    expect(after.filter(n => n.status === 'verified').map(n => n.id).sort()).toEqual(['a', 'b', 'c', 'r'])
  })

  it('עוצר בצומת המאומת הראשון ולא כותב עליו שוב', () => {
    const nodes = tree().map(n => (n.id === 'b' ? { ...n, status: 'verified' } : n))
    const ids = planNewTreeApproval(nodes, 'k1').steps.map(s => s.id)
    expect(ids).toEqual(['c', 'k1'])
  })

  it('אדם שכבר מאושר: אין מה לאשר', () => {
    expect(planNewTreeApproval(tree(), 'r').steps).toEqual([])
  })
})

describe('חסימות', () => {
  it('כפילות פתוחה בשרשרת חוסמת, עם שמות הכפולים', () => {
    const nodes = [...tree(), node('b2', 'a', 3, 'pending', { name: 'שם b' }), ...[]]
    nodes.find(n => n.id === 'b')!.name = 'שם b'
    const plan = planNewTreeApproval(nodes, 'c')
    expect(isBlocked(plan)).toBe(true)
    expect(plan.blocked.duplicates[0].nodes.map(n => n.id).sort()).toEqual(['b', 'b2'])
  })

  it('כפילות שהוכרעה "לא כפול" לא חוסמת', () => {
    const nodes = [...tree(), node('b2', 'a', 3, 'pending', { name: 'שם b' })]
    nodes.find(n => n.id === 'b')!.name = 'שם b'
    expect(isBlocked(planNewTreeApproval(nodes, 'c', new Set(['b|b2'])))).toBe(false)
  })

  it('כפילות מחוץ לשרשרת לא חוסמת', () => {
    const nodes = [...tree(), node('k3', 'c', 5, 'pending', { name: 'שם k1' })]
    nodes.find(n => n.id === 'k1')!.name = 'שם k1'
    expect(isBlocked(planNewTreeApproval(nodes, 'b'))).toBe(false)
  })

  it('צומת פסול בשרשרת חוסם', () => {
    const nodes = tree().map(n => (n.id === 'b' ? { ...n, status: 'rejected' } : n))
    expect(isBlocked(planNewTreeApproval(nodes, 'c'))).toBe(true)
  })
})

describe('סטטיסטיקה לפי דור', () => {
  it('מאושרים מתוך כלל הנפשות', () => {
    expect(generationStats(tree())).toEqual([
      { generation: 1, total: 1, approved: 1 },
      { generation: 2, total: 2, approved: 0 },
      { generation: 3, total: 1, approved: 0 },
      { generation: 4, total: 1, approved: 0 },
      { generation: 5, total: 2, approved: 0 },
    ])
  })

  it('סופר צאצאים בכל הדורות', () => {
    expect(descendantCount(tree(), 'a')).toBe(4)
    expect(descendantCount(tree(), 'k1')).toBe(0)
  })
})

describe('ביטול', () => {
  const T0 = new Date('2026-11-30T10:00:00Z')
  const approved = (): NewTreeNode[] => tree().map(n =>
    ['a', 'b', 'c'].includes(n.id)
      ? { ...n, status: 'verified', approved_at: T0.toISOString(), approval_source: 'staff', approval_note: batchNote('B1', 'c') }
      : n)

  it('הערת האצווה נקראת בחזרה', () => {
    expect(parseBatchNote(batchNote('B1', 'c'))).toEqual({ batchId: 'B1', selfId: 'c' })
    expect(parseBatchNote('הערה אחרת')).toBeNull()
  })

  it('תוך 5 דקות כל אחד מבטל, וחוזרים רק צמתי האצווה', () => {
    const r = checkUndo(approved(), 'B1', new Date(T0.getTime() + UNDO_WINDOW_MS - 1000), false)
    expect(r.ok && r.ids.sort()).toEqual(['a', 'b', 'c'])
  })

  it('אחרי 5 דקות רק מנהל', () => {
    const late = new Date(T0.getTime() + UNDO_WINDOW_MS + 1000)
    expect(checkUndo(approved(), 'B1', late, false)).toMatchObject({ ok: false, reason: 'expired' })
    expect(checkUndo(approved(), 'B1', late, true).ok).toBe(true)
  })

  it('לא מבטל חוליה שמתחתיה כבר אושר אדם אחר', () => {
    const nodes = approved().map(n => (n.id === 'k1' ? { ...n, status: 'verified' } : n))
    expect(checkUndo(nodes, 'B1', T0, true)).toMatchObject({ ok: false, reason: 'has_approved_below' })
  })

  it('אצווה שכבר בוטלה', () => {
    expect(checkUndo(tree(), 'B1', T0, true)).toMatchObject({ ok: false, reason: 'gone' })
  })
})

describe('יומן', () => {
  it('מציג מי אישר, ומסמן אצווה שבוטלה', () => {
    const rows = [
      { action: ACTION_APPROVED, user_id: 'u1', created_at: '2026-11-30T10:00:00Z', details: { batchId: 'B1', selfId: 'c', selfName: 'שם c', count: 3 } },
      { action: ACTION_APPROVED, user_id: 'u2', created_at: '2026-11-30T11:00:00Z', details: { batchId: 'B2', selfId: 'd', selfName: 'שם d', count: 1 } },
      { action: ACTION_UNDONE, user_id: 'u1', created_at: '2026-11-30T10:02:00Z', details: { batchId: 'B1' } },
    ]
    const log = buildLog(rows, new Map([['u1', 'נאמן']]))
    expect(log.map(l => l.batchId)).toEqual(['B2', 'B1'])
    expect(log[1]).toMatchObject({ by: 'נאמן', undone: true, count: 3 })
    expect(log[0]).toMatchObject({ by: 'משתמש', undone: false })
  })
})

describe('שם קצר', () => {
  it('חותך אחרי "ומרת" ו"בעל"', () => {
    expect(shortName('רבי משה ומרת מלכה')).toBe('רבי משה')
    expect(shortName('מרת רחל בעל רבי דוד')).toBe('מרת רחל')
  })
})

// ── דחייה מדורגת ──────────────────────────────────────────────────────────────
import { cleanRejectReason, effectiveEligibility, planNewTreeRejection, registrantsToReject } from './lineageNewTree'
import { findSiblingDuplicates } from './lineageDupGroups'

describe('דחייה מדורגת: הצמתים', () => {
  // שורש ← א ← ב ← ג ← ילד1, ילד2 ; ד (אח של א)
  const tree = [
    node('r', null, 0, 'verified'), node('a', 'r', 1, 'pending'), node('b', 'a', 2, 'verified'),
    node('c', 'b', 3, 'pending'), node('k1', 'c', 4, 'pending'), node('k2', 'c', 4, 'rejected'),
    node('d', 'r', 1, 'pending'),
  ]
  it('דחיית ב׳ דוחה את ב׳ ואת כל צאצאיו (גם מאושר), ולא את האבות והאחים', () => {
    expect(planNewTreeRejection(tree, 'b').sort()).toEqual(['b', 'c', 'k1'])
  })
  it('מי שכבר נדחה לא נכלל שוב', () => {
    expect(planNewTreeRejection(tree, 'b')).not.toContain('k2')
  })
  it('עלה: רק הוא עצמו. כבר נדחה: ריק', () => {
    expect(planNewTreeRejection(tree, 'k1')).toEqual(['k1'])
    expect(planNewTreeRejection(tree, 'k2')).toEqual([])
  })
  it('מעגל בנתונים לא תוקע', () => {
    const cyc = [node('x', 'y', 1, 'pending'), node('y', 'x', 2, 'pending')]
    expect(planNewTreeRejection(cyc, 'x').sort()).toEqual(['x', 'y'])
  })
})

describe('דחייה מדורגת: סיבה חובה', () => {
  it('מקבלת טקסט, מנקה רווחים', () => expect(cleanRejectReason('  אין  יחוס \n ברור ')).toBe('אין יחוס ברור'))
  it('דוחה ריק, רווחים, לא טקסט וארוך מדי', () => {
    for (const x of ['', '   ', null, undefined, 5, 'א'.repeat(501)]) expect(cleanRejectReason(x)).toBeNull()
  })
})

describe('דחייה מדורגת: מספרי זהות נשארים נדחים', () => {
  const regs = [
    { id: 'u1', lineage_node_id: 'c', eligibility_status: 'approved' },
    { id: 'u2', lineage_node_id: 'k1', eligibility_status: 'pending' },
    { id: 'u3', lineage_node_id: 'k1', eligibility_status: 'rejected' },
    { id: 'u4', lineage_node_id: 'd', eligibility_status: 'approved' },
    { id: 'u5', lineage_node_id: null, eligibility_status: 'approved' },
  ]
  it('נדחים כל הנרשמים תחת הצמתים שנדחו, בלי מי שכבר נדחה ובלי אחרים', () => {
    expect(registrantsToReject(regs, ['b', 'c', 'k1']).sort()).toEqual(['u1', 'u2'])
  })
  it('נרשם חדש או מאושר תחת צומת נדחה נשאר נדחה עם הסיבה', () => {
    const e = effectiveEligibility('approved', { status: 'rejected', rejection_reason: 'אין יחוס' })
    expect(e).toEqual({ status: 'rejected', reason: 'אין יחוס' })
  })
  it('תחת צומת לא נדחה, הסטטוס לא משתנה', () => {
    expect(effectiveEligibility('approved', { status: 'verified' })).toEqual({ status: 'approved', reason: null })
    expect(effectiveEligibility('pending', null)).toEqual({ status: 'pending', reason: null })
  })
})

describe('מיזוג כפילויות', () => {
  const sib = (id: string, name: string) => ({ id, name, parent_id: 'P', status: 'pending', relation: null, generation: 5 })
  it('מזהה כפילות, ובהסרת הממוזגים לא נשארת כפילות', () => {
    const nodes = [sib('1', 'רבי דוד והינדל שישא'), sib('2', 'רבי דוד ומרת הינדל שישא'), sib('3', 'רבי אברהם ושרה כהן')]
    const groups = findSiblingDuplicates(nodes)
    expect(groups).toHaveLength(1)
    const g = groups[0]
    expect(g.nodeIds.sort()).toEqual(['1', '2'])
    expect(g.nodeIds).toContain(g.keepId)
    const after = nodes.filter(x => !g.nodeIds.includes(x.id) || x.id === g.keepId)
    expect(findSiblingDuplicates(after)).toHaveLength(0)
  })
})
