// ─────────────────────────────────────────────────────────────────────────────
// 🔴 "לא כפול" — הכרעה אחת שכל מסלולי המיזוג מכבדים (13.12).
//
// עד היום רק סקירת הכפילויות והאישור החכם קראו את lineage_not_duplicates.
// מרכז המיזוגים, המיזוג הבטוח והמיזוג המדורג התעלמו ממנה, ולכן זוג שהוכרע
// "לא אותו אדם" חזר שם — ואף התמזג. כאן הפיצול האחיד: קבוצה מתפרקת לתתי
// קבוצות שאין בתוכן אף זוג שהוכרע "לא כפול"; תת-קבוצה של אחד — נעלמת.
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { pairKey } from './lineageDupGroups'

export async function loadNotDupSet(db: SupabaseClient): Promise<Set<string>> {
  const { rows } = await fetchAllRows<{ node_a: string; node_b: string }>((f, t) =>
    db.from('lineage_not_duplicates').select('node_a, node_b').range(f, t))
  return new Set(rows.map(r => pairKey(r.node_a, r.node_b)))
}

/** מפרק כל קבוצה כך שאין בה זוג שהוכרע "לא כפול". שומר על הסדר. */
export function splitByNotDup<T extends { id: string }>(groups: T[][], notDup: Set<string>): T[][] {
  if (!notDup.size) return groups
  const out: T[][] = []
  for (const g of groups) {
    const parts: T[][] = []
    for (const n of g) {
      const home = parts.find(p => p.every(m => !notDup.has(pairKey(m.id, n.id))))
      if (home) home.push(n); else parts.push([n])
    }
    out.push(...parts.filter(p => p.length > 1))
  }
  return out
}

/** האם יש בין המזהים זוג שהוכרע "לא כפול". */
export function hasNotDupPair(ids: string[], notDup: Set<string>): boolean {
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) if (notDup.has(pairKey(ids[i], ids[j]))) return true
  return false
}
