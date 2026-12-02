// ─────────────────────────────────────────────────────────────────────────────
// "אישור חכם": מאשרים אדם, והשרשרת שמעליו מתאשרת ומתאחדת איתו (02.12).
//
// הבעיה: שתי משפחות רשמו את אותו "אברהם כהן" בנפרד, כל אחת בשרשרת משלה, ולכן
// בעץ יש שני אברהם תחת אותו יצחק. עד היום אישור באחד מהם נחסם בעץ הדורות
// החדש ("יש כפילות פתוחה"), ומכרטסת המשפחה לא נחסם בכלל — ונוצרו שני "אברהם
// כהן" מאושרים זה לצד זה בבורר.
//
// הכלל כאן: הולכים על השרשרת מלמעלה למטה. בכל דור שבו לחוליה יש אח כפול
// (findSiblingDuplicates — הכלל האחד של הפרויקט לכפילויות), מאחדים אותם לפני
// האישור, והמפל של מנוע המיזוג מאחד גם את הבנים הזהים שמתחתיהם. אחר כך
// מאשרים את השרשרת (planApproveChain) — מהצומת שבו האדם יושב *אחרי* האיחוד.
//
// מתי מאחדים בלי לשאול: רמה A בלבד (אותו שם אחרי נרמול) ובלי סתירת בן/חתן.
// רמות B–D מוצגות כהצעה עם תיבת סימון; C/D וסתירת בן/חתן — מנהל בלבד, כמו
// בכל שאר כלי הכפילויות.
//
// 🔴 טהור: אין כאן מסד ואין כתיבה. אותה פונקציה מזינה את החלונית בדפדפן ואת
// הביצוע בשרת — כדי שמה שהמנהל רואה יהיה בדיוק מה שקורה.
// ─────────────────────────────────────────────────────────────────────────────
import { planApproveChain, type ApproveChainStep } from './lineageApproveChain'
import { findSiblingDuplicates, type DupLevel, type DupNode } from './lineageDupGroups'
import { planCascade } from './lineageMerge'

export type SmartNode = DupNode

export interface SmartMerge {
  /** מפתח הקבוצה (המזהים ממוינים) — זה מה שהמנהל מסמן כדי להסכים. */
  key: string
  generation: number
  keepId: string
  mergeIds: string[]
  /** כל השמות בקבוצה, השורד ראשון. */
  names: string[]
  /** השם שיישאר — המלא מביניהם. */
  suggestedName: string
  level: DupLevel
  relationConflict: boolean
  adminOnly: boolean
  /** מתאחד בלי לשאול (רמה A בלי סתירת בן/חתן). */
  auto: boolean
  /** האם המשתמש הנוכחי רשאי לאחד (C/D/סתירה — מנהל בלבד). */
  allowed: boolean
  /** האם יתבצע בתוכנית הזו. */
  selected: boolean
  /** כמה צמתים נוספים יתאחדו מתחתיו במפל (בנים זהים של הכפילים). */
  cascaded: number
}

export interface SmartPlan {
  /** הצומת שבו האדם יושב אחרי האיחודים. */
  selfId: string | null
  /** מה יתאשר — מהקדום לחדש. */
  steps: ApproveChainStep[]
  /** כל הכפילויות שנמצאו על השרשרת, מלמעלה למטה — גם אלה שלא נבחרו. */
  merges: SmartMerge[]
  /** צומת שנעלם באיחוד → הצומת שבלע אותו. */
  mergedInto: Record<string, string>
  /** צמתים פסולים בשרשרת שתתאשר. */
  rejected: { id: string; name: string }[]
  /** סך הצמתים שייעלמו באיחוד (כולל המפל). */
  mergedTotal: number
}

export const isAutoMerge = (g: { level: DupLevel; relationConflict: boolean }) =>
  g.level === 'A' && !g.relationConflict

export interface SmartOpts {
  /** מפתחות קבוצות שהמנהל סימן לאחד (מעבר לאוטומטיות). */
  accept?: Iterable<string>
  isAdmin?: boolean
}

export function planSmartApproval(
  nodes: SmartNode[],
  startId: string | null | undefined,
  notDup: Set<string> = new Set(),
  opts: SmartOpts = {},
): SmartPlan {
  const empty: SmartPlan = { selfId: startId ?? null, steps: [], merges: [], mergedInto: {}, rejected: [], mergedTotal: 0 }
  if (!startId) return empty
  const sim = new Map<string, SmartNode>(nodes.map(n => [n.id, { ...n }]))
  if (!sim.has(startId)) return empty
  const accept = new Set(opts.accept ?? [])
  const isAdmin = !!opts.isAdmin

  const kids = new Map<string, Set<string>>()
  for (const n of sim.values()) {
    if (!n.parent_id) continue
    const s = kids.get(n.parent_id) ?? new Set<string>()
    s.add(n.id)
    kids.set(n.parent_id, s)
  }

  const alias = new Map<string, string>()
  const resolve = (id: string) => {
    let cur = id
    for (let i = 0; i < 500 && alias.has(cur); i++) cur = alias.get(cur) as string
    return cur
  }

  /** מדמה מיזוג בזיכרון — בדיוק מה ש-mergeOne עושה במסד. */
  const absorb = (keepId: string, ids: string[]) => {
    const keep = sim.get(keepId)
    if (!keep) return
    for (const m of ids) {
      const node = sim.get(m)
      if (!node || m === keepId) continue
      for (const c of kids.get(m) ?? []) {
        const child = sim.get(c)
        if (child) child.parent_id = keepId
        const s = kids.get(keepId) ?? new Set<string>()
        s.add(c)
        kids.set(keepId, s)
      }
      kids.delete(m)
      if (node.parent_id) kids.get(node.parent_id)?.delete(m)
      // mergeOne: צומת מאושר שנבלע הופך את השורד למאושר.
      if (node.status === 'verified') keep.status = 'verified'
      sim.delete(m)
      alias.set(m, keepId)
    }
  }

  // השרשרת המקורית, מהשורש אל האדם.
  const chain: string[] = []
  const seen = new Set<string>()
  for (let cur: string | null = startId; cur && !seen.has(cur); cur = sim.get(cur)?.parent_id ?? null) {
    seen.add(cur)
    chain.unshift(cur)
  }

  const merges: SmartMerge[] = []
  let mergedTotal = 0
  for (const original of chain) {
    const cur = resolve(original)
    const node = sim.get(cur)
    if (!node?.parent_id) continue
    const siblings = [...(kids.get(node.parent_id) ?? [])].map(id => sim.get(id)).filter((x): x is SmartNode => !!x)
    const group = findSiblingDuplicates(siblings, notDup).find(g => g.nodeIds.includes(cur))
    if (!group) continue

    const auto = isAutoMerge(group)
    const allowed = !group.adminOnly || isAdmin
    const selected = allowed && (auto || accept.has(group.key))
    const mergeIds = group.nodeIds.filter(id => id !== group.keepId)
    const rec: SmartMerge = {
      key: group.key,
      generation: group.generation,
      keepId: group.keepId,
      mergeIds,
      names: [group.keepId, ...mergeIds].map(id => sim.get(id)?.name ?? ''),
      suggestedName: group.suggestedName,
      level: group.level,
      relationConflict: group.relationConflict,
      adminOnly: group.adminOnly,
      auto,
      allowed,
      selected,
      cascaded: 0,
    }
    merges.push(rec)
    if (!selected) continue

    // המפל — אותה planCascade שמנוע המיזוג מריץ בשרת (כלפי מטה בלבד).
    const cascade = planCascade([...sim.values()], group.keepId, mergeIds, { up: false, down: true })
    for (const step of cascade.steps) absorb(step.keepId, step.mergeIds)
    const keep = sim.get(group.keepId)
    if (keep) keep.name = group.suggestedName
    rec.cascaded = Math.max(cascade.totalMerged - mergeIds.length, 0)
    mergedTotal += cascade.totalMerged
  }

  const selfId = resolve(startId)
  const steps = planApproveChain(sim, selfId)
  const rejected = steps.filter(s => sim.get(s.id)?.status === 'rejected').map(s => ({ id: s.id, name: s.name }))
  return { selfId, steps, merges, mergedInto: Object.fromEntries(alias), rejected, mergedTotal }
}

/** האיחודים שיבוצעו בפועל. */
export const selectedMerges = (p: SmartPlan) => p.merges.filter(m => m.selected)
/** כפילויות על השרשרת שנשארות פתוחות (לא סומנו או אסורות למשתמש). */
export const openMerges = (p: SmartPlan) => p.merges.filter(m => !m.selected)
