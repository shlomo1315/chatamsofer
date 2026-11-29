// ─────────────────────────────────────────────────────────────────────────────
// "מצב סדר הדורות" — המספרים של מסמך ההסבר שאושר (29.11), מחושבים מהמסד בכל טעינה.
//
// ⚠️ קריאה בלבד. הבדיקה היא אותה classifyLineage שרצה ברישום ובדוח הפערים
// (lib/deepReviewGaps.ts) — לפי המסלול בעץ, ורק כשאין שיוך לפי השרשרת השמורה.
// ─────────────────────────────────────────────────────────────────────────────

import { classifyLineage, type GapBen, type GapFinding, type GapNode } from './deepReviewGaps'
import type { ApprovedRefTreeLookup } from './lineageApprovedRef'
import { FIX_PENDING_PREFIX } from './lineageChainSave'

/** היום שבו נכנסה לתוקף בדיקת חמשת הדורות ברישום (lib/earlyLineageGate.ts). */
export const GATE_SINCE = '2026-11-24'

export type FaultType = 'not_found' | 'wrong_parent' | 'short' | 'no_lineage'

export const FAULT_LABEL: Record<FaultType, string> = {
  not_found: 'השם לא נמצא בקובץ המאושר',
  wrong_parent: 'השם קיים בקובץ, אבל תחת אב אחר',
  short: 'השרשרת קצרה או שחסר בה דור',
  no_lineage: 'אין סדר דורות שמור',
}

export const STATUS_LABEL: Record<string, string> = {
  pending: 'ממתין לאישור',
  deep_review: 'בדיקה מעמיקה',
  approved: 'מאושר',
  docs_returned: 'הוחזר תיקון',
  docs_pending: 'ממתין למסמכים',
  rejected: 'נדחה',
}

export type StatusBen = GapBen & { deep_review_reason?: string | null }
export interface InviteRow { beneficiary_id: string; last_used_at: string | null }
export interface FixNoteRow { beneficiary_id: string }

export interface FaultRow {
  id: string
  family: string
  id_number: string | null
  status: string | null
  generation: number | null
  detail: string
  type: FaultType
  created_at: string | null
}

export interface LineageSystemStatus {
  statusCounts: { status: string; count: number }[]
  activeTotal: number
  links: { families: number; links: number; out: number; stuck: number; openedNoSave: number; notOpened: number }
  faults: {
    total: number
    byStatus: { status: string; count: number }[]
    byType: Record<FaultType, number>
    byGeneration: { generation: number; count: number }[]
    august: number
    november: number
    /** בלי סדר דורות שמור, ובממתין. */
    noLineagePending: number
  }
  topNames: { name: string; generation: number; count: number }[]
  topCovered: number
  pendingFaults: number
  /** תקלה 2: עברו לממתין דרך תור התיקונים (#837), והתיקון לא תאם. */
  fixPending: FaultRow[]
  /** תקלה 3: נרשמו מאז שהבדיקה עלתה, ובכל זאת בממתין. */
  postGate: FaultRow[]
  rows: FaultRow[]
}

const HANDLED = new Set(['deep_review', 'rejected'])
const STATUS_ORDER = ['pending', 'deep_review', 'approved', 'docs_returned', 'docs_pending', 'rejected']
const TOP_NAMES = 11

function faultType(f: GapFinding, approved: ApprovedRefTreeLookup): FaultType {
  if (f.kind === 'no_lineage') return 'no_lineage'
  if ((f.kind === 'not_in_ref' || f.kind === 'no_node') && f.generation != null && f.detail && !/^דור \d+ חסר/.test(f.detail)) {
    // parentName=null = האם השם קיים בדור הזה תחת אב כלשהו
    return approved(f.detail, f.generation, null) ? 'wrong_parent' : 'not_found'
  }
  return 'short'
}

const byOrder = (a: string, b: string) => {
  const ia = STATUS_ORDER.indexOf(a), ib = STATUS_ORDER.indexOf(b)
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b)
}

function countBy<T>(items: T[], key: (t: T) => string): { status: string; count: number }[] {
  const m = new Map<string, number>()
  for (const it of items) m.set(key(it), (m.get(key(it)) ?? 0) + 1)
  return [...m].map(([status, count]) => ({ status, count })).sort((a, b) => byOrder(a.status, b.status))
}

export function buildLineageSystemStatus(input: {
  bens: StatusBen[]
  nodes: GapNode[]
  approved: ApprovedRefTreeLookup
  invites: InviteRow[]
  fixNotes: FixNoteRow[]
}): LineageSystemStatus {
  const { bens, nodes, approved, invites, fixNotes } = input
  const byId = new Map(nodes.map(n => [n.id, n]))
  const benById = new Map(bens.map(b => [b.id, b]))

  const statusCounts = countBy(bens, b => b.eligibility_status ?? '-')
  const active = bens.filter(b => !HANDLED.has(b.eligibility_status ?? ''))

  // ── קישור התיקון: כל משפחה בקבוצה אחת (כמו t559-status.sql)
  const inv = new Map<string, { n: number; opened: boolean }>()
  for (const i of invites) {
    const cur = inv.get(i.beneficiary_id) ?? { n: 0, opened: false }
    inv.set(i.beneficiary_id, { n: cur.n + 1, opened: cur.opened || !!i.last_used_at })
  }
  const fixed = new Set(fixNotes.map(f => f.beneficiary_id))
  const links = { families: 0, links: 0, out: 0, stuck: 0, openedNoSave: 0, notOpened: 0 }
  for (const [id, v] of inv) {
    const b = benById.get(id)
    if (!b) continue
    links.families++
    links.links += v.n
    if (b.eligibility_status !== 'deep_review') links.out++
    else if (fixed.has(id)) links.stuck++
    else if (v.opened) links.openedNoSave++
    else links.notOpened++
  }

  // ── התיקים הפעילים שלא עוברים את חמשת הדורות
  const rows: FaultRow[] = []
  for (const b of active) {
    const f = classifyLineage(b, byId, approved)
    if (!f) continue
    rows.push({
      id: b.id,
      family: String(b.family_name ?? '').trim() || String(b.full_name ?? '').trim(),
      id_number: b.id_number,
      status: b.eligibility_status,
      generation: f.generation,
      detail: f.kind === 'no_lineage' ? '' : f.detail,
      type: faultType(f, approved),
      created_at: b.created_at ?? null,
    })
  }
  rows.sort((a, b) =>
    Number(b.status === 'pending') - Number(a.status === 'pending')
    || byOrder(a.status ?? '', b.status ?? '')
    || (a.generation ?? 99) - (b.generation ?? 99)
    || a.detail.localeCompare(b.detail))

  const byType: Record<FaultType, number> = { not_found: 0, wrong_parent: 0, short: 0, no_lineage: 0 }
  const gens = new Map<number, number>()
  let august = 0, november = 0
  for (const r of rows) {
    byType[r.type]++
    if (r.generation != null) gens.set(r.generation, (gens.get(r.generation) ?? 0) + 1)
    const m = (r.created_at ?? '').slice(5, 7)
    if (m === '08') august++
    if (m === '11') november++
  }

  const pending = rows.filter(r => r.status === 'pending')
  const names = new Map<string, { name: string; generation: number; count: number }>()
  for (const r of pending) {
    if (!r.detail || r.generation == null || (r.type !== 'not_found' && r.type !== 'wrong_parent')) continue
    const k = `${r.generation}|${r.detail}`
    const cur = names.get(k) ?? { name: r.detail, generation: r.generation, count: 0 }
    cur.count++
    names.set(k, cur)
  }
  const topNames = [...names.values()]
    .sort((a, b) => b.count - a.count || a.generation - b.generation || a.name.localeCompare(b.name))
    .slice(0, TOP_NAMES)

  return {
    statusCounts,
    activeTotal: active.length,
    links,
    faults: {
      total: rows.length,
      byStatus: countBy(rows, r => r.status ?? '-'),
      byType,
      byGeneration: [...gens].map(([generation, count]) => ({ generation, count })).sort((a, b) => a.generation - b.generation),
      august,
      november,
      noLineagePending: pending.filter(r => r.type === 'no_lineage').length,
    },
    topNames,
    topCovered: topNames.reduce((s, n) => s + n.count, 0),
    pendingFaults: pending.length,
    fixPending: pending.filter(r => (benById.get(r.id)?.deep_review_reason ?? '').startsWith(FIX_PENDING_PREFIX)),
    postGate: pending.filter(r => (r.created_at ?? '') >= GATE_SINCE),
    rows,
  }
}
