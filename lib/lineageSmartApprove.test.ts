import { describe, expect, it } from 'vitest'
import { planSmartApproval, selectedMerges, openMerges, type SmartNode } from './lineageSmartApprove'
import { pairKey } from './lineageDupGroups'

const n = (id: string, name: string, parent_id: string | null, generation: number, status = 'pending', relation: string | null = 'בן'): SmartNode =>
  ({ id, name, parent_id, generation, status, relation })

// הדוגמה של שלמה: יצחק (דור 7, מאושר) ← שני "אברהם כהן" שנרשמו בנפרד.
function example(abrahamBStatus = 'pending') {
  return [
    n('root', 'החתם סופר', null, 1, 'verified', null),
    n('y', 'יצחק כהן', 'root', 7, 'verified'),
    n('a1', 'אברהם כהן', 'y', 8),
    n('j', 'יעקב כהן', 'a1', 9),
    n('m', 'משה כהן', 'j', 10),
    n('a2', 'אברהם כהן', 'y', 8, abrahamBStatus),
    n('s', 'שמעון כהן', 'a2', 9),
  ]
}

describe('planSmartApproval — אישור עם איחוד כפילויות', () => {
  it('הדוגמה: אישור משה מאחד את שני אברהם ומאשר את כל השרשרת', () => {
    const p = planSmartApproval(example(), 'm')
    expect(selectedMerges(p)).toHaveLength(1)
    const merge = p.merges[0]
    expect(merge.auto).toBe(true)
    expect(merge.generation).toBe(8)
    expect([merge.keepId, ...merge.mergeIds].sort()).toEqual(['a1', 'a2'])
    const keep = merge.keepId
    expect(p.steps.map(s => s.id)).toEqual([keep, 'j', 'm'])
    expect(p.selfId).toBe('m')
    expect(p.rejected).toEqual([])
    // שמעון לא מאושר — האישור לא יורד למטה — אבל הוא לא בשרשרת בכלל
    expect(p.steps.some(s => s.id === 's')).toBe(false)
  })

  it('אברהם השני כבר מאושר ⇒ הוא נשאר, והאישור נעצר בו', () => {
    const p = planSmartApproval(example('verified'), 'm')
    expect(p.merges[0].keepId).toBe('a2')
    expect(p.mergedInto).toEqual({ a1: 'a2' })
    expect(p.steps.map(s => s.id)).toEqual(['j', 'm'])
  })

  it('בלי כפילות — בדיוק כמו האישור הרגיל', () => {
    const nodes = example().filter(x => x.id !== 'a2' && x.id !== 's')
    const p = planSmartApproval(nodes, 'm')
    expect(p.merges).toEqual([])
    expect(p.steps.map(s => s.id)).toEqual(['a1', 'j', 'm'])
  })

  it('🔴 שם זהה תחת אב אחר לעולם לא מתאחד', () => {
    const nodes = [
      ...example().filter(x => x.id !== 'a2' && x.id !== 's'),
      n('y2', 'יצחק לוי', 'root', 7, 'verified'),
      n('a3', 'אברהם כהן', 'y2', 8),
    ]
    const p = planSmartApproval(nodes, 'm')
    expect(p.merges).toEqual([])
  })

  it('מפל: שני אברהם עם בן זהה "יעקב כהן" ⇒ גם הבנים מתאחדים', () => {
    const nodes = [...example(), n('j2', 'יעקב כהן', 'a2', 9)]
    const p = planSmartApproval(nodes, 'm')
    expect(p.merges[0].cascaded).toBe(1)
    expect(p.mergedTotal).toBe(2)
    // משה נשאר, והשרשרת עוברת דרך היעקב ששרד
    const self = p.steps[p.steps.length - 1]
    expect(self.id).toBe('m')
    expect(p.steps).toHaveLength(3)
  })

  it('זוג שהוכרע "לא כפול" לא מוצע', () => {
    const p = planSmartApproval(example(), 'm', new Set([pairKey('a1', 'a2')]))
    expect(p.merges).toEqual([])
    expect(p.steps.map(s => s.id)).toEqual(['a1', 'j', 'm'])
  })

  it('אישה חסרה בצד אחד (רמה B) ⇒ הצעה בלבד, מתאחד רק כשסומן', () => {
    const nodes = example().map(x => (x.id === 'a2' ? { ...x, name: 'אברהם ומרת שרה כהן' } : x))
    const p = planSmartApproval(nodes, 'm')
    expect(p.merges[0].level).toBe('B')
    expect(p.merges[0].auto).toBe(false)
    expect(selectedMerges(p)).toHaveLength(0)
    expect(openMerges(p)).toHaveLength(1)

    const p2 = planSmartApproval(nodes, 'm', new Set(), { accept: [p.merges[0].key] })
    expect(selectedMerges(p2)).toHaveLength(1)
    expect(p2.merges[0].suggestedName).toBe('אברהם ומרת שרה כהן')
  })

  it('שני שמות אישה שונים (רמה D) ⇒ מנהל בלבד, גם כשסומן', () => {
    const nodes = example().map(x =>
      x.id === 'a1' ? { ...x, name: 'אברהם ומרת שרה כהן' } : x.id === 'a2' ? { ...x, name: 'אברהם ומרת רבקה כהן' } : x)
    const key = planSmartApproval(nodes, 'm').merges[0].key
    const staff = planSmartApproval(nodes, 'm', new Set(), { accept: [key] })
    expect(staff.merges[0].allowed).toBe(false)
    expect(selectedMerges(staff)).toHaveLength(0)
    const admin = planSmartApproval(nodes, 'm', new Set(), { accept: [key], isAdmin: true })
    expect(selectedMerges(admin)).toHaveLength(1)
  })

  it('צומת פסול בשרשרת מדווח', () => {
    const nodes = example().map(x => (x.id === 'j' ? { ...x, status: 'rejected' } : x))
    const p = planSmartApproval(nodes, 'm')
    expect(p.rejected.map(r => r.id)).toEqual(['j'])
  })

  it('האדם עצמו כפול (נרשם פעמיים) ⇒ מתאחד, והאישור עובר לשורד', () => {
    const nodes = [...example(), n('m2', 'משה כהן', 'j', 10, 'verified')]
    const p = planSmartApproval(nodes, 'm')
    expect(p.selfId).toBe('m2')
    expect(p.mergedInto.m).toBe('m2')
  })
})

import { planNewTreePending } from './lineageNewTree'

describe('planNewTreePending — החזרה לממתין', () => {
  const t = (id: string, parent_id: string | null, status: string, rejection_reason: string | null = null) => ({ id, parent_id, status, rejection_reason })
  it('מאושר ⇒ הוא וכל המאושרים שמתחתיו חוזרים לממתין', () => {
    const nodes = [t('a', null, 'verified'), t('b', 'a', 'verified'), t('c', 'b', 'pending'), t('d', 'c', 'verified')]
    expect(planNewTreePending(nodes, 'b').sort()).toEqual(['b', 'd'])
  })
  it('נדחה ⇒ חוזר עם הענף שנדחה איתו, לא עם דחייה נפרדת', () => {
    const nodes = [t('a', null, 'verified'), t('b', 'a', 'rejected', 'x'), t('c', 'b', 'rejected', 'x'), t('d', 'b', 'rejected', 'אחרת')]
    expect(planNewTreePending(nodes, 'b').sort()).toEqual(['b', 'c'])
  })
  it('כבר ממתין בלי מאושרים מתחת ⇒ אין מה לעשות', () => {
    expect(planNewTreePending([t('a', null, 'pending'), t('b', 'a', 'pending')], 'a')).toEqual([])
  })
})
