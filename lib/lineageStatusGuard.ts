// ─────────────────────────────────────────────────────────────────────────────
// 🔴 שומר הורדת סטטוס בעץ הדורות (02.12).
//
// ⚠️ הבאג: רבי אברהם שמואל בנימין, בעל הכתב סופר (דור 2, בקובץ המאושר), חזר
// ל"ממתין" בזמן ש-9 בניו נשארו מאושרים. הבורר מציג מאושרים בלבד, ולכן 220
// צמתים מאושרים בענף שלו (ועוד 34 בשני ענפים נוספים, 254 מתוך 378) נעלמו
// מכל בורר. משפחות נאלצו להקליד את הכתב סופר ידנית, תחת אזהרה ש"הוספה ידנית
// של דור קיים תגרום לדחייה".
//
// שמונה נתיבים יכולים להוריד צומת מ"מאושר" (סימון "לא מאושר" על נרשם, עריכת
// צומת, שינוי מרוכז, דחייה/ביטול בעץ החדש, קישור הבדיקה הציבורי, ביטול פעולה
// משיתוף). אף אחד מהם לא בדק אם הצומת הוא אב משותף.
//
// הכלל — צומת מוגן מהורדה כאשר:
//   root            — השורש (מרן החתם סופר).
//   approved_ref    — דור 2–5 שיושב בקובץ המאושר בדיוק במקום הזה (שם+דור+הורה),
//                     והוא מאושר או שיש מתחתיו מאושרים. כפיל ממתין בלי צאצאים
//                     מאושרים *אינו* מוגן — אותו מוחקים/ממזגים.
//   verified_below  — (בהורדה ל"ממתין" בלבד) יש מתחתיו צאצא מאושר שאינו חלק
//                     מאותה פעולה. בורר שמנווט דרך מאושרים בלבד לא יגיע אליו.
//                     בדחייה זה לא חל: דחייה ממילא יורדת לכל הענף.
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApprovedRefTreeLookup } from './lineageApprovedRef'
import { loadApprovedRefStrict } from './earlyLineageGate'
import { fetchAllRows } from './fetchAllRows'

export interface GuardNode { id: string; name: string; parent_id: string | null; generation: number; status: string | null }

export type ProtectReason = 'root' | 'approved_ref' | 'verified_below'

export interface ProtectedNode { id: string; name: string; reason: ProtectReason }

/** הקובץ המאושר מכסה את דורות 2–5. */
export const REF_MAX_GENERATION = 5

function childrenMap(nodes: GuardNode[]): Map<string, GuardNode[]> {
  const m = new Map<string, GuardNode[]>()
  for (const n of nodes) {
    if (!n.parent_id) continue
    const arr = m.get(n.parent_id) ?? []
    arr.push(n)
    m.set(n.parent_id, arr)
  }
  return m
}

/** האם יש בענף שמתחת לצומת צאצא מאושר שאינו ב-exclude. */
function hasVerifiedBelow(id: string, kids: Map<string, GuardNode[]>, exclude: Set<string>): boolean {
  const stack = [...(kids.get(id) ?? [])]
  const seen = new Set<string>()
  while (stack.length) {
    const n = stack.pop() as GuardNode
    if (seen.has(n.id)) continue
    seen.add(n.id)
    if (n.status === 'verified' && !exclude.has(n.id)) return true
    stack.push(...(kids.get(n.id) ?? []))
  }
  return false
}

/** האם הצומת יושב בקובץ המאושר במקומו (דורות 2–5). */
export function inApprovedRefSlot(n: GuardNode, byId: Map<string, GuardNode>, ref: ApprovedRefTreeLookup): boolean {
  const gen = Number(n.generation)
  if (gen < 2 || gen > REF_MAX_GENERATION) return false
  const parent = n.parent_id ? byId.get(n.parent_id) : undefined
  // דור 2: ההורה הוא השורש, ושמו בעץ שונה מהקובץ — הבודק מתעלם מההורה בדור 2.
  return ref(n.name, gen, parent?.name ?? null)
}

/**
 * מי מבין ids אסור להוריד ל-target. פונקציה טהורה — לבדיקות.
 *
 * ⚠️ ref=null (הקובץ לא נטען) ⇒ כל צומת בדורות 2–5 שמאושר או שיש מתחתיו
 * מאושרים נחשב מוגן. כשל בטעינה עוצר הורדה, ולא מתיר אותה בשקט.
 */
export function findProtected(
  nodes: GuardNode[],
  ids: string[],
  target: 'pending' | 'rejected',
  ref: ApprovedRefTreeLookup | null,
): ProtectedNode[] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const kids = childrenMap(nodes)
  const exclude = new Set(ids)
  const none = new Set<string>()
  const out: ProtectedNode[] = []
  for (const id of ids) {
    const n = byId.get(id)
    if (!n) continue
    if (!n.parent_id) { out.push({ id, name: n.name, reason: 'root' }); continue }
    const gen = Number(n.generation)
    if (gen >= 2 && gen <= REF_MAX_GENERATION) {
      const anchored = n.status === 'verified' || hasVerifiedBelow(id, kids, none)
      const inRef = ref ? inApprovedRefSlot(n, byId, ref) : true
      if (anchored && inRef) { out.push({ id, name: n.name, reason: 'approved_ref' }); continue }
    }
    if (target === 'pending' && hasVerifiedBelow(id, kids, exclude)) {
      out.push({ id, name: n.name, reason: 'verified_below' })
    }
  }
  return out
}

/** הודעה למשתמש. */
export function protectedMessage(list: ProtectedNode[]): string {
  const first = list[0]
  if (!first) return ''
  const why = first.reason === 'root' ? 'הוא שורש העץ'
    : first.reason === 'approved_ref' ? 'הוא חלק מסדר הדורות המאושר (הקובץ המאושר)'
    : 'יש מתחתיו דורות מאושרים, ובלעדיו הם ייעלמו מהבורר'
  const more = list.length > 1 ? ` (ועוד ${list.length - 1})` : ''
  return `אי אפשר לבטל את האישור של "${first.name}"${more}: ${why}.`
}

/**
 * גרסה שטוענת בעצמה את העץ והקובץ. מחזירה את המוגנים מתוך ids.
 * nodes — אם כבר נטענו בנתיב הקורא, כדי לחסוך שליפה.
 */
export async function guardDowngrade(
  db: SupabaseClient,
  ids: string[],
  target: 'pending' | 'rejected',
  nodes?: GuardNode[],
): Promise<ProtectedNode[]> {
  if (!ids.length) return []
  let all = nodes
  if (!all) {
    const { rows, error } = await fetchAllRows<GuardNode>((f, t) =>
      db.from('lineage_nodes').select('id, name, parent_id, generation, status').range(f, t))
    // ⚠️ כשל בטעינת העץ ⇒ חוסמים את כל המבוקש. עדיף "נסו שוב" על פני ענף שבור.
    if (error) return ids.map(id => ({ id, name: id, reason: 'approved_ref' as const }))
    all = rows
  }
  const ref = await loadApprovedRefStrict(db)
  return findProtected(all, ids, target, ref)
}
