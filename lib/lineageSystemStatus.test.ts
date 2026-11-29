import { describe, it, expect } from 'vitest'
import { buildLineageSystemStatus, type StatusBen } from './lineageSystemStatus'
import { buildApprovedRefTree } from './lineageApprovedRef'
import { FIX_PENDING_PREFIX } from './lineageChainSave'
import type { GapNode } from './deepReviewGaps'

// עץ: סופר → רבי אברהם → רבי בנימין → רבי גרשון → רבי דוד (תקין),
// ולצדו רבי אהרן בדור 2 עם רבי בנימין תחתיו (אב אחר), ורבי זרח שלא בקובץ.
const ref = [
  { key: 'r1', name: 'רבי משה סופר', generation: 1, parent_key: null },
  { key: 'r2', name: 'רבי אברהם', generation: 2, parent_key: 'r1' },
  { key: 'r2b', name: 'רבי אהרן', generation: 2, parent_key: 'r1' },
  { key: 'r3', name: 'רבי בנימין', generation: 3, parent_key: 'r2' },
  { key: 'r4', name: 'רבי גרשון', generation: 4, parent_key: 'r3' },
  { key: 'r5', name: 'רבי דוד', generation: 5, parent_key: 'r4' },
]
const nodes: GapNode[] = [
  { id: 'n1', name: 'רבי משה סופר', parent_id: null, generation: 1 },
  { id: 'n2', name: 'רבי אברהם', parent_id: 'n1', generation: 2 },
  { id: 'n3', name: 'רבי בנימין', parent_id: 'n2', generation: 3 },
  { id: 'n4', name: 'רבי גרשון', parent_id: 'n3', generation: 4 },
  { id: 'n5', name: 'רבי דוד', parent_id: 'n4', generation: 5 },
  { id: 'm2', name: 'רבי אהרן', parent_id: 'n1', generation: 2 },
  { id: 'm3', name: 'רבי בנימין', parent_id: 'm2', generation: 3 },
  { id: 'm4', name: 'רבי גרשון', parent_id: 'm3', generation: 4 },
  { id: 'm5', name: 'רבי דוד', parent_id: 'm4', generation: 5 },
  { id: 'x4', name: 'רבי זרח', parent_id: 'n3', generation: 4 },
  { id: 'x5', name: 'רבי חיים', parent_id: 'x4', generation: 5 },
]
const approved = buildApprovedRefTree(ref)

const ben = (id: string, o: Partial<StatusBen>): StatusBen => ({
  id, id_number: id, full_name: 'פרטי', family_name: `משפחה ${id}`, eligibility_status: 'pending',
  lineage_node_id: null, created_at: '2026-08-10T10:00:00Z', ...o,
})

const bens: StatusBen[] = [
  ben('ok', { lineage_node_id: 'n5' }),
  ben('miss1', { lineage_node_id: 'x5' }),
  ben('miss2', { lineage_node_id: 'x5', eligibility_status: 'approved' }),
  ben('parent', { lineage_node_id: 'm5', created_at: '2026-11-24T12:00:00Z' }),
  ben('empty', { eligibility_status: 'docs_returned' }),
  ben('fixq', { lineage_node_id: 'x5', deep_review_reason: `${FIX_PENDING_PREFIX}: נשמר`, created_at: '2026-11-02T08:00:00Z' }),
  ben('deep', { lineage_node_id: 'x5', eligibility_status: 'deep_review' }),
  ben('deep2', { lineage_node_id: 'x5', eligibility_status: 'deep_review' }),
  ben('deep3', { lineage_node_id: 'x5', eligibility_status: 'deep_review' }),
  ben('rej', { lineage_node_id: 'x5', eligibility_status: 'rejected' }),
]

const status = buildLineageSystemStatus({
  bens, nodes, approved,
  invites: [
    { beneficiary_id: 'ok', last_used_at: '2026-11-25' },
    { beneficiary_id: 'deep', last_used_at: '2026-11-25' },
    { beneficiary_id: 'deep', last_used_at: null },
    { beneficiary_id: 'deep2', last_used_at: '2026-11-25' },
    { beneficiary_id: 'deep3', last_used_at: null },
  ],
  fixNotes: [{ beneficiary_id: 'deep' }],
})

describe('buildLineageSystemStatus', () => {
  it('סופר לפי סטטוס, והתיקים הפעילים בלי בדיקה מעמיקה ונדחה', () => {
    expect(status.statusCounts).toEqual([
      { status: 'pending', count: 4 },
      { status: 'deep_review', count: 3 },
      { status: 'approved', count: 1 },
      { status: 'docs_returned', count: 1 },
      { status: 'rejected', count: 1 },
    ])
    expect(status.activeTotal).toBe(6)
  })

  it('כל משפחה שקיבלה קישור נספרת בקבוצה אחת בלבד', () => {
    expect(status.links).toEqual({ families: 4, links: 5, out: 1, stuck: 1, openedNoSave: 1, notOpened: 1 })
  })

  it('מסווג כל תקלה לסוג של המסמך', () => {
    const t = Object.fromEntries(status.rows.map(r => [r.id, r.type]))
    expect(t).toEqual({ miss1: 'not_found', miss2: 'not_found', parent: 'wrong_parent', empty: 'no_lineage', fixq: 'not_found' })
    expect(status.faults.total).toBe(5)
    expect(status.faults.byType).toEqual({ not_found: 3, wrong_parent: 1, short: 0, no_lineage: 1 })
    expect(status.faults.byGeneration).toEqual([{ generation: 3, count: 1 }, { generation: 4, count: 3 }])
    expect(status.faults.august).toBe(3)
    expect(status.faults.november).toBe(2)
    expect(status.faults.noLineagePending).toBe(0)
  })

  it('הממתינים ראשונים, ואחריהם לפי סדר הסטטוסים', () => {
    expect(status.rows.map(r => r.status)).toEqual(['pending', 'pending', 'pending', 'approved', 'docs_returned'])
    expect(status.rows[0]).toMatchObject({ id: 'parent', generation: 3, detail: 'רבי בנימין', family: 'משפחה parent' })
  })

  it('השמות המובילים נספרים רק מהממתינים', () => {
    expect(status.topNames).toEqual([
      { name: 'רבי זרח', generation: 4, count: 2 },
      { name: 'רבי בנימין', generation: 3, count: 1 },
    ])
    expect(status.topCovered).toBe(3)
    expect(status.pendingFaults).toBe(3)
  })

  it('תקלה 2 ותקלה 3', () => {
    expect(status.fixPending.map(r => r.id)).toEqual(['fixq'])
    expect(status.postGate.map(r => r.id)).toEqual(['parent'])
  })
})
