// ─────────────────────────────────────────────────────────────────────────────
// "דור קיים מאותו גזע" בקישור תיקון סדר הדורות (הקישור הציבורי).
//
// באדמין ה-"+" בעורך מציע את כל צמתי הדור (/api/admin/lineage/generation).
// בקישור הציבורי חל הכלל של כל בורר ציבורי (api/lineage, החלטת המשתמש 16.09):
// מאושרים בלבד, ובדור שמוצג לבחירה — רק מה שתואם לקובץ המאושר תחת אותו הורה.
// הדור שמעל (gen-1) משמש רק להתאמת ההורה לפי שם, ולכן די בו מאושרים.
// ─────────────────────────────────────────────────────────────────────────────
import { pickableNodes } from '@/lib/lineageApprovedColor'
import type { ApprovedRefTreeLookup } from '@/lib/lineageApprovedRef'
import type { TreeNode } from '@/lib/lineageChainEdit'

export function linkGenerationNodes(rows: TreeNode[], gen: number, inRef: ApprovedRefTreeLookup): TreeNode[] {
  const verified = rows.filter(n => (n.status ?? 'verified') === 'verified')
  const byId = new Map(verified.map(n => [n.id, n]))
  return verified.filter(n => {
    if (n.generation !== gen) return n.generation === gen - 1
    const parentName = n.parent_id ? byId.get(n.parent_id)?.name ?? null : null
    return pickableNodes([n], (name, g) => inRef(name, g, parentName)).length > 0
  })
}
