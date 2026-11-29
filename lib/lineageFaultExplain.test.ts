import { describe, it, expect } from 'vitest'
import { explainLineageFault } from './lineageFaultExplain'
import { buildApprovedRefTree } from './lineageApprovedRef'
import type { GapNode, GapBen } from './deepReviewGaps'

// קובץ מאושר: חתם סופר ← שמעון ← יוסף ← (משה | אהרן) ← אברהם
const refRows = [
  { key: 'r1', name: 'חתם סופר', generation: 1, parent_key: null },
  { key: 'r2', name: 'שמעון', generation: 2, parent_key: 'r1' },
  { key: 'r3', name: 'יוסף', generation: 3, parent_key: 'r2' },
  { key: 'r4', name: 'משה', generation: 4, parent_key: 'r3' },
  { key: 'r4b', name: 'אהרן', generation: 4, parent_key: 'r3' },
  { key: 'r5', name: 'אברהם', generation: 5, parent_key: 'r4' },
]
const approved = buildApprovedRefTree(refRows)

const nodes: GapNode[] = [
  { id: 'n1', name: 'חתם סופר', parent_id: null, generation: 1 },
  { id: 'n2', name: 'שמעון', parent_id: 'n1', generation: 2 },
  { id: 'n3', name: 'יוסף', parent_id: 'n2', generation: 3 },
  { id: 'n4', name: 'משה', parent_id: 'n3', generation: 4 },
  { id: 'n5', name: 'אברהם', parent_id: 'n4', generation: 5 },
  { id: 'n6', name: 'דוד', parent_id: 'n5', generation: 6 },
  { id: 'x4', name: 'בנימין', parent_id: 'n3', generation: 4 },
  { id: 'x5', name: 'אברהם', parent_id: 'x4', generation: 5 },
  { id: 'x6', name: 'דוד', parent_id: 'x5', generation: 6 },
]
const byId = new Map(nodes.map(n => [n.id, n]))
const ben = (over: Partial<GapBen>): GapBen => ({
  id: 'b', id_number: '1', full_name: 'פלוני', family_name: 'פלוני', eligibility_status: 'deep_review', lineage_node_id: null, ...over,
})
const explain = (b: GapBen, extra: Partial<Parameters<typeof explainLineageFault>[0]> = {}) =>
  explainLineageFault({ ben: b, byId, refRows, approved, ...extra })

describe('explainLineageFault — מה התקלה', () => {
  it('דור 4 שאינו בקובץ: מסמן את הדור, מה בעץ ומה מצופה', () => {
    const r = explain(ben({ lineage_node_id: 'x6' }))
    expect(r.ok).toBe(false)
    expect(r.failedGeneration).toBe(4)
    expect(r.label).toBe('דור 2–5 אינו בקובץ המאושר')
    const g4 = r.rows.find(x => x.generation === 4)!
    expect(g4).toMatchObject({ name: 'בנימין', ok: false })
    expect(g4.expected.sort()).toEqual(['אהרן', 'משה'])
    expect(r.rows.find(x => x.generation === 3)!.ok).toBe(true)
    // אחרי הדור הכושל אין הכרעה
    expect(r.rows.find(x => x.generation === 5)!.ok).toBeNull()
    expect(r.replyText).toContain('בדור 4 נרשם "בנימין" כבן של יוסף')
    expect(r.replyText).toContain('משה')
  })

  it('משפחה שיושבת בתוך חמשת הדורות: הודעה מתאימה ושורת "המשפחה"', () => {
    const r = explain(ben({ lineage_node_id: 'n3' }))
    expect(r.finding?.kind).toBe('too_shallow')
    expect(r.failedGeneration).toBe(4)
    expect(r.rows.find(x => x.generation === 4)).toMatchObject({ isFamily: true, ok: false })
    expect(r.replyText).toContain('בתוך חמשת הדורות')
  })

  it('סדר תקין: ok, כל הדורות הנבדקים מסומנים תקינים, ונוסח שמודיע על מעבר לאישור', () => {
    const r = explain(ben({ lineage_node_id: 'n6' }))
    expect(r.ok).toBe(true)
    expect(r.rows.filter(x => x.generation >= 2 && x.generation <= 5).every(x => x.ok)).toBe(true)
    expect(r.replyText).toContain('תקין כעת')
  })

  it('בלי שיוך לעץ: נבדקת השרשרת השמורה, ודור חסר מסומן', () => {
    const r = explain(ben({ lineage_chain: [
      { generation: 1, name: 'חתם סופר' }, { generation: 2, name: 'שמעון' }, { generation: 4, name: 'משה' }, { generation: 5, name: 'אברהם' },
    ] }))
    expect(r.failedGeneration).toBe(3)
    expect(r.rows.find(x => x.generation === 3)).toMatchObject({ name: '', ok: false, expected: ['יוסף'] })
    expect(r.replyText).toContain('בדור 3 לא נרשם שם')
  })

  it('תשובות המשפחה מהקישור — מהחדשה לישנה, עם השרשרת שנשלחה; ומצב הקישור', () => {
    const r = explain(ben({ lineage_node_id: 'x6' }), {
      suggestions: [
        { created_at: '2026-11-25T10:00:00Z', status: 'pending', payload: { text: 'ישן', chain: [] } },
        { created_at: '2026-11-27T10:00:00Z', status: 'pending', payload: { text: 'תיקנו', chain: [{ generation: 4, name: 'משה' }] } },
      ],
      invite: { created_at: '2026-11-24T00:00:00Z', last_used_at: '2026-11-27T09:00:00Z', expires_at: '2026-12-24T00:00:00Z', revoked_at: null },
      now: new Date('2026-11-29T00:00:00Z'),
    })
    expect(r.answers.map(a => a.text)).toEqual(['תיקנו', 'ישן'])
    expect(r.answers[0].chain).toEqual([{ generation: 4, name: 'משה' }])
    expect(r.link).toEqual({ sent: true, opened: true, expired: false })
  })

  it('בלי קישור — link=null', () => {
    expect(explain(ben({ lineage_node_id: 'x6' })).link).toBeNull()
  })
})
