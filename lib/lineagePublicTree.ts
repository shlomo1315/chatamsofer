// ─────────────────────────────────────────────────────────────────────────────
// רשימת הבחירה של "+" בעורך סדר הדורות, בקישור התיקון הציבורי.
//
// 🔴 בניהול "+" מציע "דור קיים מאותו גזע" (/api/admin/lineage/generation),
// ובקישור לא הועבר מקור — המשפחה יכלה רק להקליד, בלי לראות את הרשימה כמו
// ברישום. כאן המקור הוא /api/lineage?all=1: אותו נתיב ציבורי של בורר הרישום,
// מאושרים בלבד (סדר ייחוס אינו נבנה על צומת שטרם נבדק).
//
// כל המאושרים (~380, ‏75KB) נטענים פעם אחת, וכל "+" מסנן מהם את הדור ואת
// הדור שמעליו — בדיוק הצורה שמחזיר נתיב הניהול. כשל לא נשמר במטמון.
// ─────────────────────────────────────────────────────────────────────────────
import type { TreeNode } from '@/lib/lineageChainEdit'

type Fetcher = (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>

export function publicGenerationLoader(fetcher: Fetcher = (u) => fetch(u)) {
  let all: Promise<TreeNode[]> | null = null
  const loadAll = () => {
    all ??= fetcher('/api/lineage?all=1')
      .then(async res => {
        if (!res.ok) throw new Error('load failed')
        const data = await res.json() as { nodes?: unknown }
        return Array.isArray(data?.nodes) ? data.nodes as TreeNode[] : []
      })
      .catch(e => { all = null; throw e })
    return all
  }
  return async (gen: number): Promise<TreeNode[]> => {
    const nodes = await loadAll()
    return nodes.filter(n => n.generation === gen || n.generation === gen - 1)
  }
}
