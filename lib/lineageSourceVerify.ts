// ─────────────────────────────────────────────────────────────────────────────
// אימות עץ הדורות מול הספרים (לשונית "אימות מול הספרים", 28.12).
//
// מה זה: עץ המקור (lib/lineageSourceTree.json — פליטת בית סופריהם, פרדס משה,
// המכלול; לכל אדם מקור ועמוד) מול העץ החי. ההליכה מלמעלה למטה: צומת מזוהה רק
// תחת הורה שכבר זוהה, כך ששם נפוץ ("רבי משה סופר") אינו מתחבר לענף אחר.
//
// 🔴 טהור וקריאה בלבד: אין כאן מסד ואין כתיבה. הדוח אינו משנה סטטוס של צומת
// או של משפחה; כל הכרעה נשארת במסכי האישור הקיימים.
//
// ⚠️ הזיהוי נשען על כינויים שנבדקו מראש (aliases בקובץ), ורק אחריהם על sameName
// — הכלל האחד של הפרויקט להשוואת שמות. כתיב חדש שלא זוהה מופיע בתור "חריגות"
// או "רשימות חלקיות" ולא נעלם: עדיף פריט מיותר להכרעה מזיהוי שגוי.
//
// ⚠️ גבול הוודאות: הספרים מפרטים בעיקר עד דור 4–5. "מעוגן" = השרשרת מתחברת
// לאדם מתועד; הדורות שמתחתיו אינם מוכחים מהספרים.
// ─────────────────────────────────────────────────────────────────────────────

import rawTree from './lineageSourceTree.json'
import { normalizeName } from './lineageChainDiff'
import { sameName } from './lineageRefAlign'

export type MatchLevel = 'sure' | 'likely' | 'weak'
/** 0 = הספרים אינם מפרטים ילדים; 1 = רשימה חלקית (ילד או שניים); 2 = רשימת משפחה. */
export type KidsListed = 0 | 1 | 2

export interface SourceRef { book: string; page?: string }
export interface SourcePerson {
  id: string
  parent: string | null
  gen: number
  name: string
  spouse: string
  sources: SourceRef[]
  kidsListed: KidsListed
  aliases: [string, MatchLevel][]
}
export interface SourceTree { version: string; persons: SourcePerson[] }

export interface VerifyNode { id: string; name: string; parent_id: string | null; generation: number; status?: string | null }
export interface VerifyBen { lineage_node_id: string | null; eligibility_status?: string | null }

export type Verdict = 'full' | 'anchored' | 'partial' | 'exception' | 'gen2' | 'detached' | 'none'

export const VERDICT_LABEL: Record<Verdict, string> = {
  full: 'מעוגן במלואו',
  anchored: 'מעוגן עד גבול הספרים',
  partial: 'מעוגן, רשימת הילדים בספר חלקית',
  exception: 'חריגה: אינו ברשימת הילדים שבספר',
  gen2: 'דור 2 אינו מילדי החתם סופר',
  detached: 'הצומת מנותק מהשורש',
  none: 'אין שיוך לעץ',
}

export interface PersonBrief { id: string; gen: number; name: string; spouse: string; source: string }
/** שם שנרשם תחת אדם מתועד ואינו בין ילדיו שבספר. */
export interface BreakItem {
  /** מפתח ההכרעה: ההורה שבספר + השם שנרשם (מנורמל). יציב בין ריצות. */
  key: string
  /** הילד של החתם סופר שבראש הענף (מזהה בעץ המקור), או null לדור 2. */
  branchId: string | null
  /** המסלול בעץ המקור, מדור 2 עד ההורה. */
  path: string[]
  label: string
  gen: number
  parent: PersonBrief
  /** ילדי ההורה כפי שהם בספר — הראיה שמולה מכריעים. */
  listedKids: string[]
  families: number
  nodeIds: string[]
  statuses: string[]
}
export interface AddItem { person: PersonBrief; parent: PersonBrief | null; labels: string[]; families: number; nodeIds: string[] }
export interface RejectedItem { nodeId: string; label: string; gen: number; person: PersonBrief; level: MatchLevel; verifiedTwin: boolean; families: number }
export interface WeakItem { label: string; gen: number; person: PersonBrief; level: MatchLevel; families: number; nodeIds: string[] }

export interface BranchStat { person: PersonBrief; families: number }

export interface SourceVerifyReport {
  /** משפחות לפי ענף (ילד החתם סופר שאליו השרשרת מתחברת). */
  branches: BranchStat[]
  sourceVersion: string
  sourcePersons: number
  nodes: { total: number; matched: number; verified: number; rejected: number; pending: number }
  families: { total: number; byVerdict: Record<Verdict, number>; byAnchorGen: Record<number, number> }
  /** אנשים בספרים (דורות 2–5) שאין להם שום צומת בעץ. */
  inBooksNoNode: number
  exceptions: BreakItem[]
  partial: BreakItem[]
  gen2: BreakItem[]
  toAdd: AddItem[]
  rejectedInBooks: RejectedItem[]
  weak: WeakItem[]
}

const REL_SUFFIX = /\s*\((בן|חתן|בת)\)\s*$/
const keyOf = (name: string) => normalizeName(String(name ?? '').replace(REL_SUFFIX, ''))

export function sourceLine(p: Pick<SourcePerson, 'sources'>): string {
  return p.sources.map(s => (s.page ? `${s.book} עמ' ${s.page}` : s.book)).join(' · ') || 'אין מקור'
}

/** מפתח הכרעה לשם שנרשם תחת אדם מתועד. */
export const decisionKey = (parentPersonId: string, label: string) => `${parentPersonId}|${keyOf(label)}`

const brief = (p: SourcePerson): PersonBrief => ({ id: p.id, gen: p.gen, name: p.name, spouse: p.spouse, source: sourceLine(p) })

export const SOURCE_TREE = rawTree as unknown as SourceTree

export interface SourceIndex {
  persons: Map<string, SourcePerson>
  pKids: Map<string, SourcePerson[]>
  rootPerson: SourcePerson | null
  /** ילד של parent ששמו מתאים, או null. אותו כלל לדוח הכולל ולבדיקת משפחה בודדת. */
  findKid: (name: string, parent: SourcePerson) => { person: SourcePerson; level: MatchLevel } | null
}

const indexCache = new WeakMap<SourceTree, SourceIndex>()
export function sourceIndex(tree: SourceTree = SOURCE_TREE): SourceIndex {
  const cached = indexCache.get(tree)
  if (cached) return cached
  const persons = new Map(tree.persons.map(p => [p.id, p]))
  const pKids = new Map<string, SourcePerson[]>()
  let rootPerson: SourcePerson | null = null
  for (const p of tree.persons) {
    if (!p.parent) { rootPerson = rootPerson ?? p; continue }
    const arr = pKids.get(p.parent); if (arr) arr.push(p); else pKids.set(p.parent, [p])
  }
  const aliasOf = new Map<string, Map<string, MatchLevel>>()
  for (const p of tree.persons) aliasOf.set(p.id, new Map(p.aliases.map(([l, lv]) => [keyOf(l), lv])))
  const rank: Record<MatchLevel, number> = { sure: 0, likely: 1, weak: 2 }
  const findKid: SourceIndex['findKid'] = (name, parent) => {
    const k = keyOf(name)
    const sibs = pKids.get(parent.id) ?? []
    let best: { person: SourcePerson; level: MatchLevel } | null = null
    for (const s of sibs) {
      const lv = aliasOf.get(s.id)?.get(k)
      if (lv && (!best || rank[lv] < rank[best.level])) best = { person: s, level: lv }
    }
    if (best) return best
    // כתיב שלא נראה בהצלבה: sameName מול הכינויים הוודאיים, ורק כשהוא חד-משמעי בין האחים.
    const hits = sibs.filter(s => s.aliases.some(([l, lv]) => lv === 'sure' && sameName(name, l)))
    return hits.length === 1 ? { person: hits[0], level: 'likely' } : null
  }
  const idx = { persons, pKids, rootPerson, findKid }
  indexCache.set(tree, idx)
  return idx
}

/** 🔴 שורש = דור 1 בלי הורה. אם יש כמה, זה שיש לו הכי הרבה ילדים (lineage_restore_from_approved). */
export function findRootNode<T extends VerifyNode>(nodes: T[]): T | null {
  const kidCount = new Map<string, number>()
  for (const n of nodes) if (n.parent_id) kidCount.set(n.parent_id, (kidCount.get(n.parent_id) ?? 0) + 1)
  return nodes.filter(n => !n.parent_id && n.generation === 1)
    .sort((a, b) => (kidCount.get(b.id) ?? 0) - (kidCount.get(a.id) ?? 0))[0] ?? null
}

export const personBrief = (p: SourcePerson): PersonBrief => brief(p)

interface Anchor { person: SourcePerson; breakId: string | null }

export function buildSourceVerify(
  nodesIn: VerifyNode[],
  bens: VerifyBen[],
  tree: SourceTree = SOURCE_TREE,
): SourceVerifyReport {
  const { persons, pKids, rootPerson, findKid } = sourceIndex(tree)

  // ── העץ החי ──
  const byId = new Map(nodesIn.map(n => [n.id, n]))
  const kids = new Map<string, VerifyNode[]>()
  for (const n of nodesIn) {
    if (!n.parent_id) continue
    const arr = kids.get(n.parent_id); if (arr) arr.push(n); else kids.set(n.parent_id, [n])
  }
  const rootNode = findRootNode(nodesIn)

  // משפחות לכל צומת, כולל כל מה שמתחתיו.
  const direct = new Map<string, number>()
  for (const b of bens) if (b.lineage_node_id) direct.set(b.lineage_node_id, (direct.get(b.lineage_node_id) ?? 0) + 1)
  const total = new Map<string, number>()
  const order: VerifyNode[] = []
  const reach = new Set<string>()
  if (rootNode) {
    const stack = [rootNode]
    while (stack.length) {
      const n = stack.pop() as VerifyNode
      if (reach.has(n.id)) continue // מעגל במסד: לא נכנסים פעמיים
      reach.add(n.id); order.push(n)
      for (const c of kids.get(n.id) ?? []) stack.push(c)
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const n = order[i]
      let t = direct.get(n.id) ?? 0
      for (const c of kids.get(n.id) ?? []) t += total.get(c.id) ?? 0
      total.set(n.id, t)
    }
  }

  // ── הליכה מלמעלה למטה ──
  const match = new Map<string, { person: SourcePerson; level: MatchLevel }>()
  const anchor = new Map<string, Anchor>()
  const breaks: { node: VerifyNode; parent: SourcePerson }[] = []

  if (rootNode && rootPerson) {
    match.set(rootNode.id, { person: rootPerson, level: 'sure' })
    anchor.set(rootNode.id, { person: rootPerson, breakId: null })
    const queue: VerifyNode[] = [rootNode]
    const seen = new Set<string>([rootNode.id])
    while (queue.length) {
      const n = queue.shift() as VerifyNode
      const m = match.get(n.id)
      const a = anchor.get(n.id) as Anchor
      for (const c of kids.get(n.id) ?? []) {
        if (seen.has(c.id)) continue
        seen.add(c.id)
        const hit = m ? findKid(c.name, m.person) : null
        if (hit) {
          match.set(c.id, hit)
          anchor.set(c.id, { person: hit.person, breakId: null })
        } else if (m) {
          breaks.push({ node: c, parent: m.person })
          anchor.set(c.id, { person: m.person, breakId: c.id })
        } else {
          anchor.set(c.id, a) // מתחת לנקודת השבירה: אותו עוגן
        }
        queue.push(c)
      }
    }
  }

  const branchOf = (p: SourcePerson): SourcePerson | null => {
    let x: SourcePerson | undefined = p
    while (x && x.gen > 2) x = x.parent ? persons.get(x.parent) : undefined
    return x && x.gen === 2 ? x : null
  }
  const pathOf = (p: SourcePerson): string[] => {
    const out: string[] = []
    for (let x: SourcePerson | undefined = p; x && x.gen >= 2; x = x.parent ? persons.get(x.parent) : undefined) out.unshift(x.name)
    return out
  }
  const branchFam = new Map<string, number>()

  // ── קביעה לכל משפחה ──
  const byVerdict: Record<Verdict, number> = { full: 0, anchored: 0, partial: 0, exception: 0, gen2: 0, detached: 0, none: 0 }
  const byAnchorGen: Record<number, number> = {}
  for (const b of bens) {
    let v: Verdict
    const a = b.lineage_node_id ? anchor.get(b.lineage_node_id) : undefined
    if (!b.lineage_node_id || !byId.has(b.lineage_node_id)) v = 'none'
    else if (!a) v = 'detached'
    else {
      byAnchorGen[a.person.gen] = (byAnchorGen[a.person.gen] ?? 0) + 1
      const br = branchOf(a.person)
      if (br) branchFam.set(br.id, (branchFam.get(br.id) ?? 0) + 1)
      if (!a.breakId) v = 'full'
      else if (a.person.gen <= 1) v = 'gen2'
      else v = a.person.kidsListed === 2 ? 'exception' : a.person.kidsListed === 1 ? 'partial' : 'anchored'
    }
    byVerdict[v]++
  }

  // ── תורים ──
  const groupBreaks = (rows: { node: VerifyNode; parent: SourcePerson }[]): BreakItem[] => {
    const g = new Map<string, BreakItem>()
    for (const { node, parent } of rows) {
      const k = decisionKey(parent.id, node.name)
      let it = g.get(k)
      if (!it) {
        it = {
          key: k, branchId: branchOf(parent)?.id ?? null, path: pathOf(parent),
          label: node.name, gen: node.generation, parent: brief(parent),
          listedKids: (pKids.get(parent.id) ?? []).map(x => (x.spouse ? `${x.name} + ${x.spouse}` : x.name)),
          families: 0, nodeIds: [], statuses: [],
        }
        g.set(k, it)
      }
      it.families += total.get(node.id) ?? 0
      it.nodeIds.push(node.id)
      const st = node.status ?? 'pending'
      if (!it.statuses.includes(st)) it.statuses.push(st)
    }
    return [...g.values()].sort((x, y) => y.families - x.families || x.label.localeCompare(y.label, 'he'))
  }
  // 🔴 צומת שנדחה ואין תחתיו משפחות כבר טופל — אינו פריט להכרעה.
  const open = breaks.filter(b => !(b.node.status === 'rejected' && (total.get(b.node.id) ?? 0) === 0))
  const exceptions = groupBreaks(open.filter(b => b.parent.gen > 1 && b.parent.kidsListed === 2))
  const partial = groupBreaks(open.filter(b => b.parent.gen > 1 && b.parent.kidsListed === 1))
  const gen2 = groupBreaks(open.filter(b => b.parent.gen <= 1))

  const nodesOf = new Map<string, VerifyNode[]>()
  for (const [id, m] of match) {
    const n = byId.get(id) as VerifyNode
    const arr = nodesOf.get(m.person.id); if (arr) arr.push(n); else nodesOf.set(m.person.id, [n])
  }

  const toAdd: AddItem[] = []
  let inBooksNoNode = 0
  for (const p of tree.persons) {
    if (p.gen < 2 || p.gen > 5) continue
    const ns = nodesOf.get(p.id) ?? []
    if (!ns.length) { inBooksNoNode++; continue }
    if (ns.some(n => n.status === 'verified')) continue
    const families = ns.reduce((s, n) => s + (total.get(n.id) ?? 0), 0)
    const par = p.parent ? persons.get(p.parent) : undefined
    toAdd.push({ person: brief(p), parent: par ? brief(par) : null, labels: [...new Set(ns.map(n => n.name))], families, nodeIds: ns.map(n => n.id) })
  }
  toAdd.sort((x, y) => y.families - x.families || x.person.id.localeCompare(y.person.id))

  const rejectedInBooks: RejectedItem[] = []
  const weakMap = new Map<string, WeakItem>()
  for (const [id, m] of match) {
    const n = byId.get(id) as VerifyNode
    if (n.status === 'rejected') {
      rejectedInBooks.push({
        nodeId: id, label: n.name, gen: n.generation, person: brief(m.person), level: m.level,
        verifiedTwin: (nodesOf.get(m.person.id) ?? []).some(x => x.status === 'verified'),
        families: total.get(id) ?? 0,
      })
    }
    if (m.level !== 'sure') {
      const k = `${m.person.id}|${keyOf(n.name)}`
      const it = weakMap.get(k) ?? { label: n.name, gen: n.generation, person: brief(m.person), level: m.level, families: 0, nodeIds: [] }
      it.families += total.get(id) ?? 0
      it.nodeIds.push(id)
      weakMap.set(k, it)
    }
  }
  rejectedInBooks.sort((x, y) => Number(x.verifiedTwin) - Number(y.verifiedTwin) || y.families - x.families || x.gen - y.gen)
  const weak = [...weakMap.values()].sort((x, y) => y.families - x.families || x.label.localeCompare(y.label, 'he'))

  const count = (s: string) => nodesIn.filter(n => (n.status ?? 'pending') === s).length
  const branches: BranchStat[] = (pKids.get(rootPerson?.id ?? '') ?? [])
    .map(p => ({ person: brief(p), families: branchFam.get(p.id) ?? 0 }))
    .sort((x, y) => y.families - x.families)
  return {
    branches,
    sourceVersion: tree.version,
    sourcePersons: tree.persons.length,
    nodes: { total: nodesIn.length, matched: match.size, verified: count('verified'), rejected: count('rejected'), pending: count('pending') },
    families: { total: bens.length, byVerdict, byAnchorGen },
    inBooksNoNode,
    exceptions, partial, gen2, toAdd, rejectedInBooks, weak,
  }
}
