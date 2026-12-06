// ─────────────────────────────────────────────────────────────────────────────
// הכנסת צמתים מהעץ לקובץ המאושר (lineage_approved_ref) — משותף למסך "המאושרים
// בעץ" ולאישור בעץ הדורות החדש.
//
// 🔴 (06.12, החלטת שלמה) אישור דור 2–5 בעץ החדש = הוא נכנס לקובץ המאושר. בלי זה
// הצומת היה "מאושר" בעץ, אבל שער הבדיקה המעמיקה (שבודק דורות 2–5 מול הקובץ
// בלבד) המשיך להחזיק את המשפחות שמתחתיו.
//
// הכללים (כמו שהיו במסך "המאושרים בעץ"):
//   • מפתח השורה: tree:<id הצומת>. parent_key = שורת האב בקובץ (refKeyOf).
//   • לפי סדר הדורות: אב לפני ילד, וילד רק כשאביו כבר בקובץ.
//   • דור 3 ומעלה חייב שורת אב בקובץ; אחרת מדלגים (לא נכשלים).
// ⚠️ "בקובץ" נקבע באותו בודק שצובע ירוק בכרטסות (computeApproved).
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { computeApproved, refKeyOf, type ApprovedTreeNode, type RefRowLite } from './lineageApprovedTree'

export const REF_TREE_KEY_PREFIX = 'tree:'
/** דורות 2–5 נבדקים מול הקובץ המאושר (שער הבדיקה המעמיקה). */
export const REF_MIN_GENERATION = 2
export const REF_MAX_GENERATION = 5

// מטמון מסך "המאושרים בעץ" (60 שניות) — כל כתיבה לקובץ מכל מסך מקדמת את המונה,
// והמסך טוען מחדש כשהמונה השתנה.
let _epoch = 0
export const bumpApprovedTreeCache = () => { _epoch++ }
export const approvedTreeCacheEpoch = () => _epoch

export interface RefInsertPlan {
  rows: RefRowLite[]
  approved: { id: string; key: string }[]
  skipped: { id: string; reason: string }[]
}

/** התכנית בלבד (בלי מסד). לא משנה את tree שהתקבל. */
export function planApprovedRefInsert(ids: string[], tree: ApprovedTreeNode[], refs: RefRowLite[]): RefInsertPlan {
  const byId = new Map(tree.map(n => [n.id, { ...n }]))
  const approved: { id: string; key: string }[] = []
  const skipped: { id: string; reason: string }[] = []
  const rows: RefRowLite[] = []
  const live = [...refs]

  const wanted = [...new Set(ids)].map(id => byId.get(id))
  for (const n of wanted.filter((x): x is ApprovedTreeNode => !!x).sort((a, b) => a.generation - b.generation)) {
    const parent = n.parent_id ? byId.get(n.parent_id) : undefined
    if (n.generation < REF_MIN_GENERATION) { skipped.push({ id: n.id, reason: 'דור לא מתאים' }); continue }
    if (n.ok) { skipped.push({ id: n.id, reason: 'כבר מאושר' }); continue }
    if (!parent || !parent.ok) { skipped.push({ id: n.id, reason: 'האב עדיין לא מאושר' }); continue }
    const parentKey = refKeyOf(parent, parent.parent_id ? (byId.get(parent.parent_id)?.name ?? null) : null, live)
    if (n.generation >= 3 && !parentKey) { skipped.push({ id: n.id, reason: 'האב לא נמצא בקובץ המאושר' }); continue }
    const row: RefRowLite = { key: `${REF_TREE_KEY_PREFIX}${n.id}`, name: n.name, generation: n.generation, parent_key: parentKey }
    rows.push(row); live.push(row); n.ok = true
    approved.push({ id: n.id, key: row.key })
  }
  for (const id of new Set(ids)) if (!byId.has(id) && !skipped.some(s => s.id === id)) skipped.push({ id, reason: 'לא נמצא' })
  return { rows, approved, skipped }
}

/** מכניס לקובץ לפי התכנית. זורק בכשל כתיבה. */
export async function approveRefNodes(
  db: SupabaseClient, ids: string[], tree: ApprovedTreeNode[], refs: RefRowLite[],
): Promise<Omit<RefInsertPlan, 'rows'>> {
  const plan = planApprovedRefInsert(ids, tree, refs)
  if (plan.rows.length) {
    const { error } = await db.from('lineage_approved_ref').insert(plan.rows)
    if (error) throw new Error(error.message)
  }
  // הקורא מסתמך על tree מעודכן (כמו קודם): מסמנים את מי שנכנס.
  const ok = new Set(plan.approved.map(a => a.id))
  for (const n of tree) if (ok.has(n.id)) n.ok = true
  return { approved: plan.approved, skipped: plan.skipped }
}

export interface RefNodeRow { id: string; name: string; generation: number; parent_id: string | null; status?: string | null }

/** העץ (בלי נדחים) והקובץ, לחישוב "מי בקובץ". */
export async function loadApprovedTreeData(db: SupabaseClient) {
  const [nodes, refs] = await Promise.all([
    fetchAllRows<RefNodeRow>((from, to) => db.from('lineage_nodes')
      .select('id, name, generation, parent_id, status')
      .neq('status', 'rejected').order('id').range(from, to)),
    fetchAllRows<RefRowLite>((from, to) => db.from('lineage_approved_ref')
      .select('key, name, generation, parent_key').order('key').range(from, to)),
  ])
  if (nodes.error || refs.error) throw new Error('שגיאה בטעינת העץ או הקובץ המאושר')
  return { nodes: nodes.rows, refs: refs.rows, tree: computeApproved(nodes.rows, refs.rows) }
}

/**
 * הצומת ואבותיו שמאושרים בעץ (verified) בדורות 2–5 — מי שאישור בעץ החדש מכניס
 * לקובץ. מהשורש כלפי מטה.
 */
export function verifiedChainForRef(nodes: RefNodeRow[], selfId: string): string[] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const out: string[] = []
  const seen = new Set<string>()
  let cur = byId.get(selfId)
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    if (cur.status === 'verified' && cur.generation >= REF_MIN_GENERATION && cur.generation <= REF_MAX_GENERATION) out.push(cur.id)
    cur = cur.parent_id ? byId.get(cur.parent_id) : undefined
  }
  return out.reverse()
}

/** אחרי אישור בעץ החדש: הצומת ואבותיו המאושרים (דורות 2–5) נכנסים לקובץ. */
export async function addApprovedChainToRef(db: SupabaseClient, selfId: string): Promise<Omit<RefInsertPlan, 'rows'>> {
  const { nodes, refs, tree } = await loadApprovedTreeData(db)
  const ids = verifiedChainForRef(nodes, selfId)
  if (!ids.length) return { approved: [], skipped: [] }
  return approveRefNodes(db, ids, tree, refs)
}

/**
 * אילו מפתחות אפשר למחוק: רק tree:, ורק כשאין תחתם בקובץ ילד שאינו נמחק איתם
 * (כמו בביטול במסך "המאושרים בעץ"). אב של שורה שנשארת — נשאר גם הוא.
 */
export function planRefKeyRemoval(keys: string[], children: { key: string; parent_key: string | null }[]) {
  const want = new Set(keys.filter(k => k.startsWith(REF_TREE_KEY_PREFIX)))
  let changed = true
  while (changed) {
    changed = false
    for (const c of children) {
      if (c.parent_key && want.has(c.parent_key) && !want.has(c.key)) { want.delete(c.parent_key); changed = true }
    }
  }
  return { remove: [...want], kept: keys.filter(k => !want.has(k)) }
}

/** ביטול אצווה בעץ החדש: מוחק מהקובץ את מה שהאצווה הכניסה (עם אותו כלל ילדים). */
export async function removeRefKeys(db: SupabaseClient, keys: string[]): Promise<{ removed: string[]; kept: string[] }> {
  const clean = keys.filter(k => typeof k === 'string' && k.startsWith(REF_TREE_KEY_PREFIX))
  if (!clean.length) return { removed: [], kept: [] }
  const { data, error } = await db.from('lineage_approved_ref').select('key, parent_key').in('parent_key', clean)
  if (error) throw new Error(error.message)
  const plan = planRefKeyRemoval(clean, (data ?? []) as { key: string; parent_key: string | null }[])
  if (plan.remove.length) {
    const { error: de } = await db.from('lineage_approved_ref').delete().in('key', plan.remove)
    if (de) throw new Error(de.message)
  }
  return { removed: plan.remove, kept: plan.kept }
}
