import { planNewTreeRejection, type NewTreeNode } from '@/lib/lineageNewTree'

// ─────────────────────────────────────────────────────────────────────────────
// דחייה מרוכזת בעץ הדורות: לוגיקה טהורה (בחירה, טווח, חישוב מה יושפע).
// הדחייה עצמה והביטול רצים במסד כפונקציות אטומיות (20261202_lineage_reject_bulk.sql).
// החישוב כאן הוא לתצוגה מיידית ולבדיקות, והשרת מחשב מחדש את אותם מספרים.
// ─────────────────────────────────────────────────────────────────────────────

export const MAX_BULK_ROOTS = 5000
export const ACTION_BULK_REJECTED = 'lineage_bulk_rejected'
export const ACTION_BULK_REJECT_UNDONE = 'lineage_bulk_reject_undone'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** מזהי צמתים תקינים בלבד, בלי כפילויות. null אם הקלט לא תקין או ריק או גדול מדי. */
export function cleanRootIds(x: unknown): string[] | null {
  if (!Array.isArray(x) || x.length === 0 || x.length > MAX_BULK_ROOTS) return null
  if (!x.every(v => typeof v === 'string' && UUID.test(v))) return null
  return [...new Set(x as string[])]
}

type Row = Pick<NewTreeNode, 'id' | 'name' | 'parent_id' | 'generation' | 'status'>

/** כל הצמתים בסדר העץ (אב לפני ילדיו, אחים לפי שם), כך שמשפחות סמוכות מופיעות ברצף. */
export function treeOrder<T extends Row>(nodes: T[]): T[] {
  const kids = new Map<string | null, T[]>()
  const ids = new Set(nodes.map(n => n.id))
  for (const n of nodes) {
    const key = n.parent_id && ids.has(n.parent_id) ? n.parent_id : null
    kids.set(key, [...(kids.get(key) ?? []), n])
  }
  const out: T[] = []
  const seen = new Set<string>()
  const walk = (n: T) => {
    if (seen.has(n.id)) return
    seen.add(n.id); out.push(n)
    for (const k of (kids.get(n.id) ?? []).sort((a, b) => a.name.localeCompare(b.name, 'he'))) walk(k)
  }
  for (const r of (kids.get(null) ?? []).sort((a, b) => a.generation - b.generation || a.name.localeCompare(b.name, 'he'))) walk(r)
  return out
}

export interface RowFilter { generation: number | null; q: string; status: 'all' | 'pending' | 'verified' | 'rejected' }

/** שורות לתצוגה: דור אחד, חיפוש לפי שם וסינון לפי סטטוס. הסדר נשמר מ-treeOrder. */
export function filterRows<T extends Row>(ordered: T[], f: RowFilter): T[] {
  const q = f.q.trim()
  return ordered.filter(n =>
    (f.generation == null || n.generation === f.generation)
    && (f.status === 'all' || (n.status ?? 'pending') === f.status)
    && (!q || n.name.includes(q)))
}

/** טווח "מ-X עד Y" לפי מספרי שורה (מתחילים ב-1, כולל שני הקצוות, בכל סדר). */
export function rangeIds<T extends { id: string }>(rows: T[], from: number, to: number): string[] {
  if (!Number.isFinite(from) || !Number.isFinite(to) || rows.length === 0) return []
  const lo = Math.max(1, Math.min(from, to)), hi = Math.min(rows.length, Math.max(from, to))
  return lo > hi ? [] : rows.slice(lo - 1, hi).map(r => r.id)
}

export interface BulkPlan {
  /** צמתים שיידחו (הנבחרים וכל צאצאיהם, בלי מי שכבר נדחה) */
  ids: string[]
  /** משפחות: צמתים שיידחו ואין להם אב שנדחה באותה פעולה */
  families: number
  /** מספר הדורות השונים שנוגעים בהם */
  levels: number
}

export function planBulkRejection(nodes: NewTreeNode[], rootIds: string[]): BulkPlan {
  const set = new Set<string>()
  for (const r of rootIds) for (const id of planNewTreeRejection(nodes, r)) set.add(id)
  const byId = new Map(nodes.map(n => [n.id, n]))
  let families = 0
  const gens = new Set<number>()
  for (const id of set) {
    const n = byId.get(id)
    if (!n) continue
    gens.add(n.generation)
    if (!n.parent_id || !set.has(n.parent_id)) families++
  }
  return { ids: [...set], families, levels: gens.size }
}

export interface BulkBatch {
  id: string; reason: string; node_count: number; reg_count: number
  created_at: string; created_by: string | null; undone_at: string | null
}
