import { describe, it, expect } from 'vitest'
import { planOutOfRef, type OorNode, type OorBen } from './outOfRefRejection'
import { familyCanEditLineage } from './familyLineageEdit'
import { autoSendSkipReason } from './lineageInquiry'
import { isOutOfRefReason, outOfRefReason } from './outOfRefReason'
import { lineageOrderFixEmail } from './emailTemplates'

// The approved file: the Ktav Sofer (2) → the Frei (3) → Gestetner (4)
const REF = new Set(['כתב סופר|2', 'פריי|3', 'גשטטנר|4'])
const inRef = (name: string, g: number) => REF.has(`${name}|${g}`)

const N = (id: string, name: string, parent: string | null, g: number, status = 'pending'): OorNode =>
  ({ id, name, parent_id: parent, generation: g, status })
const nodes: OorNode[] = [
  N('root', 'החתם סופר', null, 1, 'verified'),
  N('ks', 'כתב סופר', 'root', 2, 'verified'),
  N('frei', 'פריי', 'ks', 3, 'verified'),
  N('gst', 'גשטטנר', 'frei', 4, 'verified'),
  N('fam1', 'כהן', 'gst', 5),                     // gen 5 not in the file → rejected
  N('bad3', 'לא ידוע לנו דרך מי', 'ks', 3),       // an extra child of the Ktav Sofer
  N('bad4', 'לוי', 'bad3', 4),                     // under it — also not in the file
  N('deep', 'משפחה עמוקה', 'bad4', 7),
  N('ver', 'מאושר ידנית', 'ks', 3, 'verified'),    // verified outside the file — not touched
  N('old', 'נדחה מכבר', 'ks', 3, 'rejected'),
  N('spec', 'חריג', 'ks', 3),                      // there is an exception below it
]
const B = (id: string, node: string, st = 'pending', extra: Partial<OorBen> = {}): OorBen =>
  ({ id, id_number: id, full_name: 'א', family_name: 'ב', eligibility_status: st, lineage_node_id: node, email: 'a@b.co', ...extra })

describe('planOutOfRef', () => {
  const bens = [
    B('b1', 'deep'), B('b2', 'deep', 'deep_review'), B('b3', 'deep', 'approved'), B('b4', 'deep', 'docs_pending'),
    B('b5', 'gst'), B('b6', 'ver'), B('b7', 'old'), B('b8', 'spec', 'pending', { is_special: true }),
    B('b9', 'spec'), B('b10', 'fam1'), B('b11', 'deep', 'rejected'),
  ]
  const p = planOutOfRef(nodes, bens, inRef)

  it('rejects gens 2–5 outside the file, not verified, not already rejected, and not above an exception', () => {
    expect(p.nodes.map(n => n.id).sort()).toEqual(['bad3', 'bad4', 'fam1'])
    expect(p.skippedSpecialNodes.map(n => n.id)).toEqual(['spec'])
  })
  it('only open families under a faulty node; the reason points to the highest node', () => {
    expect(p.families.map(f => f.id).sort()).toEqual(['b1', 'b10', 'b2', 'b7', 'b9'])
    const b1 = p.families.find(f => f.id === 'b1')!
    expect(b1.generation).toBe(3)
    expect(b1.reason).toBe(outOfRefReason(3, 'לא ידוע לנו דרך מי'))
    expect(p.nodes.find(n => n.id === 'bad3')!.familiesBelow).toBe(2)
  })
  it('an exception family is not touched even under a faulty node', () => {
    expect(p.families.some(f => f.id === 'b8')).toBe(false)
  })
})

describe('the reason "סדר הדורות אינו תקין"', () => {
  const reason = outOfRefReason(3, 'פלוני')
  it('the family can fix it', () => {
    expect(isOutOfRefReason(reason)).toBe(true)
    expect(familyCanEditLineage('rejected', reason)).toBe(true)
    expect(familyCanEditLineage('rejected', null)).toBe(false)
    expect(familyCanEditLineage('rejected', 'נדחה ידנית')).toBe(false)
  })
  it('the automatic link is not blocked', () => {
    expect(autoSendSkipReason({ eligibility_status: 'rejected', deep_review_reason: reason, lineage_node_id: 'x', email: 'a@b.co', lineage_link_sent_at: null, lineage_inquiry_returned_at: null })).toBeNull()
  })
  it('the email: "אינו תקין" + "לא תוכלו להיכנס", and a reminder in the subject', () => {
    const m = lineageOrderFixEmail({ recipientName: 'כהן', link: 'https://x/y', invalid: true })
    expect(m.subject).toBe('סדר הדורות אינו תקין — חובה לתקן')
    expect(m.html).toContain('אינו תקין')
    expect(m.html).toContain('לא תוכלו להיכנס למערכת ולקבל הטבות')
    expect(lineageOrderFixEmail({ recipientName: 'כהן', link: 'https://x/y', invalid: true, reminder: true }).subject).toBe('תזכורת: סדר הדורות אינו תקין — חובה לתקן')
  })
})
