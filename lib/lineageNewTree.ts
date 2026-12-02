// ─────────────────────────────────────────────────────────────────────────────
// "עץ הדורות החדש" — הלוגיקה הטהורה של הלשונית (בלי מסד ובלי רשת).
//
// הכלל: האישור עולה למעלה ואינו יורד למטה. מאשרים אדם ← הוא ואבותיו הממתינים
// מתאשרים, עד הצומת המאומת הראשון. ילדים ונכדים לא נוגעים.
//
// 🔴 "מה יתאשר" מחושב ב-planApproveChain (lib/lineageApproveChain.ts), אותה
// פונקציה שמזינה את אישור הנרשם. כאן אין הגדרה מקבילה.
// ─────────────────────────────────────────────────────────────────────────────
import { planApproveChain, type ApproveChainNode, type ApproveChainStep } from './lineageApproveChain'
import { findSiblingDuplicates, type DupLevel, type DupNode } from './lineageDupGroups'

export interface NewTreeNode extends ApproveChainNode {
  relation: string | null
  approved_at: string | null
  approved_by: string | null
  approval_source: string | null
  approval_note: string | null
  rejection_reason?: string | null
}

export interface GenerationStat { generation: number; total: number; approved: number }

/** ביטול חופשי תוך חלון הזמן הזה; אחריו רק מנהל. */
export const UNDO_WINDOW_MS = 5 * 60 * 1000

export const ACTION_APPROVED = 'lineage_chain_approved'
export const ACTION_UNDONE = 'lineage_chain_undone'
export const ACTION_REJECTED = 'lineage_chain_rejected'

const NOTE_PREFIX = 'עץ הדורות החדש'

/** ההערה שנרשמת על כל צומת באצווה — מזהה האצווה והאדם שנלחץ עליו. */
export const batchNote = (batchId: string, selfId: string) => `${NOTE_PREFIX}|${batchId}|${selfId}`

export function parseBatchNote(note: string | null | undefined): { batchId: string; selfId: string } | null {
  const p = (note ?? '').split('|')
  if (p.length !== 3 || p[0] !== NOTE_PREFIX || !p[1] || !p[2]) return null
  return { batchId: p[1], selfId: p[2] }
}

/** מאושרים מתוך כלל הנפשות, לכל דור. */
export function generationStats(nodes: Pick<ApproveChainNode, 'generation' | 'status'>[]): GenerationStat[] {
  const by = new Map<number, GenerationStat>()
  for (const n of nodes) {
    const s = by.get(n.generation) ?? { generation: n.generation, total: 0, approved: 0 }
    s.total++
    if (n.status === 'verified') s.approved++
    by.set(n.generation, s)
  }
  return [...by.values()].sort((a, b) => a.generation - b.generation)
}

/** כמה צאצאים (כל הדורות) יושבים מתחת לצומת. מוגן מפני מעגלים. */
export function descendantCount(nodes: Pick<ApproveChainNode, 'id' | 'parent_id'>[], id: string) {
  const kids = new Map<string, string[]>()
  for (const n of nodes) if (n.parent_id) kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n.id])
  const seen = new Set<string>([id])
  const stack = [id]
  let count = 0
  while (stack.length) {
    for (const k of kids.get(stack.pop()!) ?? []) {
      if (seen.has(k)) continue
      seen.add(k); count++; stack.push(k)
    }
  }
  return count
}

export interface DupBlock { level: DupLevel; generation: number; nodes: { id: string; name: string }[] }

export interface ApprovalPlan {
  steps: ApproveChainStep[]
  /** כפילות פתוחה בשרשרת, או צומת פסול — מונעים אישור. */
  blocked: { rejected: { id: string; name: string }[]; duplicates: DupBlock[] }
}

/**
 * מה יאושר אם יאושר startId, ואם אפשר לאשר בכלל.
 * חסימה: צומת פסול בשרשרת, או כפילות פתוחה (אחים עם אותו שם) שאחד מחבריה בשרשרת.
 */
export function planNewTreeApproval(
  nodes: NewTreeNode[],
  startId: string,
  notDup: Set<string> = new Set(),
): ApprovalPlan {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const steps = planApproveChain(byId, startId)
  const inChain = new Set(steps.map(s => s.id))

  const rejected = steps.filter(s => byId.get(s.id)?.status === 'rejected').map(s => ({ id: s.id, name: s.name }))

  const duplicates: DupBlock[] = []
  if (steps.length) {
    for (const g of findSiblingDuplicates(nodes as DupNode[], notDup)) {
      if (!g.nodeIds.some(id => inChain.has(id))) continue
      duplicates.push({
        level: g.level,
        generation: g.generation,
        nodes: g.nodeIds.map(id => ({ id, name: byId.get(id)?.name ?? '' })),
      })
    }
  }
  return { steps, blocked: { rejected, duplicates } }
}

export const isBlocked = (p: ApprovalPlan) => p.blocked.rejected.length > 0 || p.blocked.duplicates.length > 0

export type UndoCheck =
  | { ok: true; ids: string[] }
  | { ok: false; reason: 'gone' | 'expired' | 'has_approved_below'; error: string }

/**
 * האם אפשר לבטל אצווה. מחזיר את הצמתים שיחזרו לממתין.
 *
 * ⚠️ לא מבטלים חוליה שמתחתיה כבר אושר אדם אחר מחוץ לאצווה: זה היה משאיר מאושר
 * מתחת לממתין — בדיוק ההפך מהכלל. קודם מבטלים את האישור שמתחת.
 */
export function checkUndo(nodes: NewTreeNode[], batchId: string, now: Date, isAdmin: boolean): UndoCheck {
  const batch = nodes.filter(n => n.status === 'verified' && parseBatchNote(n.approval_note)?.batchId === batchId)
  if (!batch.length) return { ok: false, reason: 'gone', error: 'האישור הזה כבר בוטל או שונה' }

  const at = Math.max(...batch.map(n => (n.approved_at ? Date.parse(n.approved_at) : 0)))
  if (!isAdmin && now.getTime() - at > UNDO_WINDOW_MS) {
    return { ok: false, reason: 'expired', error: 'עברו יותר מ-5 דקות מהאישור. ביטול אחרי כן רק למנהל' }
  }

  const ids = new Set(batch.map(n => n.id))
  const below = nodes.find(n => n.status === 'verified' && n.parent_id && ids.has(n.parent_id) && !ids.has(n.id))
  if (below) {
    return { ok: false, reason: 'has_approved_below', error: `אי אפשר לבטל: ${below.name} מתחתיו כבר מאושר. קודם מבטלים אותו` }
  }
  return { ok: true, ids: [...ids] }
}

export interface LogEntry {
  batchId: string
  selfId: string
  selfName: string
  count: number
  at: string
  by: string
  undone: boolean
  /** כמה כפילויות אוחדו באותו אישור (האישור החכם). */
  merged?: number
}

interface LogRow { action: string; user_id: string | null; created_at: string; details: Record<string, unknown> | null }

/** היומן מתוך activity_log: אישורים, מסומנים "בוטל" אם יש ביטול לאותה אצווה. */
export function buildLog(rows: LogRow[], staff: Map<string, string>): LogEntry[] {
  const undone = new Set(rows.filter(r => r.action === ACTION_UNDONE).map(r => String(r.details?.batchId ?? '')))
  return rows
    .filter(r => r.action === ACTION_APPROVED)
    .map(r => ({
      batchId: String(r.details?.batchId ?? ''),
      selfId: String(r.details?.selfId ?? ''),
      selfName: String(r.details?.selfName ?? ''),
      count: Number(r.details?.count ?? 0),
      at: r.created_at,
      by: (r.user_id && staff.get(r.user_id)) || 'משתמש',
      undone: undone.has(String(r.details?.batchId ?? '')),
      merged: Number(r.details?.merged ?? 0),
    }))
    .sort((a, b) => b.at.localeCompare(a.at))
}

/** התיאור הקצר של מה שהתאשר: "רבי משה" או "רבי משה ועוד 2 אבות". */
export const shortName = (s: string) => s.replace(/ ומרת.*$/, '').replace(/ בעל .*$/, '')

// ─────────────────────────────────────────────────────────────────────────────
// דחייה מדורגת (30.11, בהוראת שלמה): דחיית דור דוחה את כל צאצאיו, וכל מי שנרשם
// תחתיו (מספרי זהות) נשאר "נדחה" לתמיד, גם אם נרשם שוב. הסיבה נשמרת בצומת
// ומוצגת לנרשם בכניסה. ⚠️ זה מבטל את הכלל הקודם "העץ לא כותב סטטוס לכרטסת".
// ─────────────────────────────────────────────────────────────────────────────

export const REJECT_REASON_MAX = 500

/** סיבה תקינה (חובה, מנוקה מרווחים) או null. */
export function cleanRejectReason(x: unknown): string | null {
  if (typeof x !== 'string') return null
  const s = x.trim().replace(/\s+/g, ' ')
  return s && s.length <= REJECT_REASON_MAX ? s : null
}

/** הצומת וכל צאצאיו (כל הדורות) שעדיין לא נדחו. מוגן מפני מעגלים. */
export function planNewTreeRejection(
  nodes: Pick<ApproveChainNode, 'id' | 'parent_id' | 'status'>[], nodeId: string,
): string[] {
  const kids = new Map<string, string[]>()
  for (const n of nodes) if (n.parent_id) kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n.id])
  const seen = new Set<string>([nodeId])
  const stack = [nodeId]
  while (stack.length) {
    for (const k of kids.get(stack.pop()!) ?? []) {
      if (!seen.has(k)) { seen.add(k); stack.push(k) }
    }
  }
  const status = new Map(nodes.map(n => [n.id, n.status]))
  return [...seen].filter(id => status.get(id) !== 'rejected')
}

export interface RegistrantLite { id: string; lineage_node_id: string | null; eligibility_status: string | null }

/** הנרשמים שמקושרים לאחד הצמתים שנדחו ועוד אינם "נדחה". */
export function registrantsToReject(regs: RegistrantLite[], rejectedNodeIds: Iterable<string>): string[] {
  const set = new Set(rejectedNodeIds)
  return regs.filter(r => r.lineage_node_id && set.has(r.lineage_node_id) && r.eligibility_status !== 'rejected').map(r => r.id)
}

/**
 * נרשם (חדש או קיים) שמקושר לצומת נדחה נשאר נדחה, בלי קשר לסטטוס שנכתב לו.
 * אותו כלל נאכף במסד בטריגר (20261201_lineage_reject_cascade.sql).
 */
export function effectiveEligibility(
  eligibility: string | null, linkedNode: { status: string | null; rejection_reason?: string | null } | null | undefined,
): { status: string | null; reason: string | null } {
  if (linkedNode?.status === 'rejected') return { status: 'rejected', reason: linkedNode.rejection_reason ?? null }
  return { status: eligibility, reason: null }
}

// ─────────────────────────────────────────────────────────────────────────────
// "החזר לממתין" מהקליק הימני (02.12).
//
// הכלל: אין מאושר מתחת לממתין. לכן החזרת דור לממתין מחזירה גם את כל המאושרים
// שמתחתיו. ודור שנדחה — חוזר יחד עם הענף שנדחה *איתו* (אותה סיבת דחייה);
// צאצא שנדחה בנפרד, מסיבה אחרת, נשאר נדחה.
// ─────────────────────────────────────────────────────────────────────────────
export const ACTION_PENDING = 'lineage_chain_pending'

export function planNewTreePending(
  nodes: Pick<NewTreeNode, 'id' | 'parent_id' | 'status' | 'rejection_reason'>[], nodeId: string,
): string[] {
  const self = nodes.find(n => n.id === nodeId)
  if (!self) return []
  const kids = new Map<string, string[]>()
  for (const n of nodes) if (n.parent_id) kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n.id])
  const byId = new Map(nodes.map(n => [n.id, n]))
  const seen = new Set<string>([nodeId])
  const stack = [nodeId]
  while (stack.length) {
    for (const k of kids.get(stack.pop()!) ?? []) if (!seen.has(k)) { seen.add(k); stack.push(k) }
  }
  const selfReason = self.status === 'rejected' ? (self.rejection_reason ?? null) : undefined
  return [...seen].filter(id => {
    const n = byId.get(id)
    if (!n) return false
    if (id === nodeId) return n.status !== 'pending'
    if (n.status === 'verified') return true
    return n.status === 'rejected' && selfReason !== undefined && (n.rejection_reason ?? null) === selfReason
  })
}
