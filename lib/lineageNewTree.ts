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
}

export interface GenerationStat { generation: number; total: number; approved: number }

/** ביטול חופשי תוך חלון הזמן הזה; אחריו רק מנהל. */
export const UNDO_WINDOW_MS = 5 * 60 * 1000

export const ACTION_APPROVED = 'lineage_chain_approved'
export const ACTION_UNDONE = 'lineage_chain_undone'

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
    }))
    .sort((a, b) => b.at.localeCompare(a.at))
}

/** התיאור הקצר של מה שהתאשר: "רבי משה" או "רבי משה ועוד 2 אבות". */
export const shortName = (s: string) => s.replace(/ ומרת.*$/, '').replace(/ בעל .*$/, '')
