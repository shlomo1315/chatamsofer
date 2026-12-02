// ─────────────────────────────────────────────────────────────────────────────
// "מי כתב את השם הזה?" — משפחות שכדאי לחבר לדור שנוסף/אושר בעץ (02.12).
//
// הסיפור: מוסיפים בעץ דור 7 "משה כהן" תחת "יעקב כהן". כמה משפחות כבר כתבו
// בטופס הרישום, בשרשרת שלהן, "משה כהן" בדור 7 ו"יעקב כהן" בדור 6 — אבל בעץ
// הן תלויות גבוה יותר (ישר על יעקב, או על אב קדום), או לא משויכות בכלל.
// כאן מוצאים אותן לפי lineage_chain (מה שהן עצמן הקלידו), כדי לחבר בלחיצה.
//
// 🟢 ודאי: השם והאב זהים אחרי נרמול (autoMergeKey), והמשפחה יושבת היום על
//    שרשרת האבות של הדור (או לא משויכת) — כלומר זה אותו גזע.
// 🟡 לבדיקה: שם דומה (אותו בעל ושם משפחה, coupleKey), או שהמשפחה משויכת
//    היום לענף אחר. לא מסומן מראש.
// ❌ לא מוצג: אב שונה בשרשרת — זה אדם אחר באותו שם (נכד על שם סבו).
//
// ⚠️ משפחה שיושבת מתחת לכפיל של הדור (אח באותו שם) אינה כאן — היא עוברת
// באיחוד הכפילות, יחד עם כל הענף.
//
// 🔴 טהור: בלי מסד. הצעה בלבד — השיוך עצמו עובר דרך /api/admin/lineage/assign.
// ─────────────────────────────────────────────────────────────────────────────
import { autoMergeKey } from './lineageMerge'
import { coupleKey } from './lineageApprovedRef'
import { lineageIdentityKey } from './lineageNameFormat'

export interface CandNode { id: string; name: string; parent_id: string | null; generation: number; status?: string | null }
export interface CandChainEntry { generation: number; name: string; relation?: string | null }
export interface CandBen {
  id: string
  full_name: string | null
  family_name: string | null
  lineage_node_id: string | null
  lineage_chain: unknown
  eligibility_status: string | null
}

export interface Candidate {
  id: string
  name: string
  tier: 'green' | 'yellow'
  reason: string
  /** מה המשפחה הקלידה בדור של האב ובדור עצמו. */
  wroteParent: string
  wroteSelf: string
  /** כמה דורות יש בשרשרת שלה מתחת לדור הזה (יחוברו תחתיו). */
  below: number
  currentNodeId: string | null
}

const sameName = (a: string, b: string): 'strong' | 'weak' | null => {
  const ka = autoMergeKey(a), kb = autoMergeKey(b)
  if (ka && ka === kb) return 'strong'
  if (lineageIdentityKey(a) && lineageIdentityKey(a) === lineageIdentityKey(b)) return 'strong'
  const ca = coupleKey(a), cb = coupleKey(b)
  if (ca && ca === cb) return 'weak'
  return null
}

function readChain(raw: unknown): CandChainEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((e): e is CandChainEntry =>
    !!e && typeof e === 'object' && typeof (e as CandChainEntry).generation === 'number' && typeof (e as CandChainEntry).name === 'string')
}

export function findConnectCandidates(target: CandNode, nodes: CandNode[], bens: CandBen[]): Candidate[] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const parent = target.parent_id ? byId.get(target.parent_id) : undefined
  if (!parent) return []
  const g = target.generation

  const kids = new Map<string, string[]>()
  for (const n of nodes) if (n.parent_id) kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n.id])
  const subtree = (root: string) => {
    const out = new Set<string>([root])
    const st = [root]
    while (st.length) for (const k of kids.get(st.pop()!) ?? []) if (!out.has(k)) { out.add(k); st.push(k) }
    return out
  }
  const mine = subtree(target.id)
  // כפילי הדור (אחים באותו שם) — המשפחות שתחתיהם עוברות באיחוד, לא כאן.
  const twins = new Set<string>()
  for (const sib of kids.get(parent.id) ?? []) {
    if (sib === target.id) continue
    const s = byId.get(sib)
    if (s && s.status !== 'rejected' && sameName(s.name, target.name)) for (const id of subtree(sib)) twins.add(id)
  }
  // שרשרת האבות של הדור — משפחה שיושבת עליה (או לא משויכת) היא מאותו גזע.
  const ancestors = new Set<string>()
  for (let c: CandNode | undefined = parent; c && !ancestors.has(c.id); c = c.parent_id ? byId.get(c.parent_id) : undefined) ancestors.add(c.id)

  const out: Candidate[] = []
  for (const b of bens) {
    if (b.eligibility_status === 'rejected') continue
    const cur = b.lineage_node_id
    if (cur && (mine.has(cur) || twins.has(cur))) continue
    const chain = readChain(b.lineage_chain)
    const self = chain.find(e => e.generation === g)
    const dad = chain.find(e => e.generation === g - 1)
    if (!self || !dad) continue
    const nm = sameName(self.name, target.name)
    const pm = sameName(dad.name, parent.name)
    if (!nm || !pm) continue

    const onTrunk = !cur || ancestors.has(cur)
    const strong = nm === 'strong' && pm === 'strong' && onTrunk
    out.push({
      id: b.id,
      name: `${b.full_name ?? ''} ${b.family_name ?? ''}`.trim() || 'ללא שם',
      tier: strong ? 'green' : 'yellow',
      reason: !onTrunk ? 'משויכת היום לענף אחר בעץ'
        : nm === 'weak' || pm === 'weak' ? 'השם כתוב קצת אחרת'
        : cur ? 'יושבת היום גבוה יותר באותו גזע' : 'עדיין לא משויכת לעץ',
      wroteParent: dad.name,
      wroteSelf: self.name,
      below: chain.filter(e => e.generation > g).length,
      currentNodeId: cur,
    })
  }
  return out.sort((a, b) => (a.tier === b.tier ? a.name.localeCompare(b.name, 'he') : a.tier === 'green' ? -1 : 1))
}
