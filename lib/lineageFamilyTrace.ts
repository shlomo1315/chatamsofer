// ─────────────────────────────────────────────────────────────────────────────
// בדיקת משפחה בודדת מול הספרים (לשונית "אימות מול הספרים" → "בדיקת משפחה").
//
// מקבל את שרשרת הצמתים של המשפחה, מהשורש עד הצומת שלה, ומחזיר לכל דור אם הוא
// מופיע בספר, ולמשפחה כולה תשובה אחת.
//
// 🔴 אותו כלל זיהוי כמו הדוח הכולל (sourceIndex.findKid): דור מזוהה רק תחת הורה
// שכבר זוהה. כך התשובה כאן אינה יכולה לחלוק על המספרים שבתמונת המצב.
// 🔴 טהור וקריאה בלבד.
// ─────────────────────────────────────────────────────────────────────────────

import {
  decisionKey, findRootNode, personBrief, sourceIndex, SOURCE_TREE,
  type MatchLevel, type PersonBrief, type SourceTree, type VerifyNode,
} from './lineageSourceVerify'
import type { Decision } from './lineageSourceDecisions'

export type RungState =
  | 'book'        // מופיע בספר תחת ההורה
  | 'not_listed'  // בספר רשימת ילדים מלאה, והשם אינו בה
  | 'partial'     // בספר רשימה חלקית, והשם אינו בה
  | 'beyond'      // הספר אינו מפרט את ילדי ההורה
  | 'not_child'   // נרשם כדור 2 ואינו מילדי החתם סופר
  | 'below'       // מתחת לנקודה שבה הספרים נגמרים או נשברים

export interface Rung {
  nodeId: string
  generation: number
  name: string
  status: string
  state: RungState
  person: PersonBrief | null
  level: MatchLevel | null
  /** רק בנקודת השבירה: ילדי ההורה שבספר, ומפתח ההכרעה. */
  listedKids?: string[]
  decisionKey?: string
  decision?: Decision | null
}

export type Answer = 'yes' | 'yes_decided' | 'anchored' | 'open' | 'wrong' | 'inquiry' | 'not_child' | 'no_chain'

export const ANSWER_LABEL: Record<Answer, string> = {
  yes: 'כן. כל הדורות שנרשמו מופיעים בספרים',
  yes_decided: 'כן. הייחוס אושר בהכרעה',
  anchored: 'מתחבר לענף שמופיע בספרים',
  open: 'מחכה להכרעה',
  wrong: 'הוכרע: טעות ברישום',
  inquiry: 'בבירור',
  not_child: 'הדור השני אינו מילדי החתם סופר',
  no_chain: 'אי אפשר לבדוק: אין שיוך תקין לעץ',
}
export const ANSWER_TONE: Record<Answer, 'ok' | 'wait' | 'bad'> = {
  yes: 'ok', yes_decided: 'ok', anchored: 'ok', open: 'wait', inquiry: 'wait', wrong: 'bad', not_child: 'bad', no_chain: 'bad',
}

export interface FamilyTrace {
  answer: Answer
  /** משפט אחד שמסביר את התשובה. */
  explain: string
  rungs: Rung[]
  /** האדם האחרון בשרשרת שמופיע בספר. */
  anchor: PersonBrief | null
  /** יש בשרשרת זיהוי שם שאינו ודאי. */
  hasWeakMatch: boolean
}

export function traceFamily(
  nodeId: string | null | undefined,
  byId: Map<string, VerifyNode>,
  rootId: string | null,
  decisions: Map<string, Decision>,
  tree: SourceTree = SOURCE_TREE,
): FamilyTrace {
  const none = (explain: string): FamilyTrace => ({ answer: 'no_chain', explain, rungs: [], anchor: null, hasWeakMatch: false })
  if (!nodeId) return none('המשפחה אינה משויכת לצומת בעץ הדורות.')
  if (!byId.has(nodeId)) return none('הצומת שהמשפחה משויכת אליו אינו קיים בעץ.')

  // מהצומת למעלה עד השורש; שומר מפני מעגל במסד.
  const chain: VerifyNode[] = []
  const seen = new Set<string>()
  for (let n = byId.get(nodeId); n && !seen.has(n.id); n = n.parent_id ? byId.get(n.parent_id) : undefined) {
    seen.add(n.id); chain.unshift(n)
  }
  if (!rootId || chain[0]?.id !== rootId) return none('השרשרת של המשפחה אינה מגיעה עד החתם סופר (צומת מנותק).')

  const { rootPerson, pKids, findKid } = sourceIndex(tree)
  if (!rootPerson) return none('עץ המקור ריק.')

  const rungs: Rung[] = []
  let parent = rootPerson
  let broken = false
  let weak = false
  let breakRung: Rung | null = null
  chain.forEach((n, i) => {
    const base = { nodeId: n.id, generation: n.generation, name: n.name, status: n.status ?? 'pending' }
    if (i === 0) { rungs.push({ ...base, state: 'book', person: personBrief(rootPerson), level: 'sure' }); return }
    if (broken) { rungs.push({ ...base, state: 'below', person: null, level: null }); return }
    const hit = findKid(n.name, parent)
    if (hit) {
      if (hit.level !== 'sure') weak = true
      rungs.push({ ...base, state: 'book', person: personBrief(hit.person), level: hit.level })
      parent = hit.person
      return
    }
    broken = true
    const state: RungState = parent.gen <= 1 ? 'not_child' : parent.kidsListed === 2 ? 'not_listed' : parent.kidsListed === 1 ? 'partial' : 'beyond'
    const key = decisionKey(parent.id, n.name)
    breakRung = {
      ...base, state, person: null, level: null,
      listedKids: (pKids.get(parent.id) ?? []).map(x => (x.spouse ? `${x.name} + ${x.spouse}` : x.name)),
      decisionKey: key, decision: decisions.get(key) ?? null,
    }
    rungs.push(breakRung)
  })

  const anchor = personBrief(parent)
  const br = breakRung as Rung | null
  const done = (answer: Answer, explain: string): FamilyTrace => ({ answer, explain, rungs, anchor, hasWeakMatch: weak })
  if (!br) return done('yes', `השרשרת מזוהה בספרים עד ${anchor.name} (דור ${anchor.gen}), שהוא הדור האחרון שנרשם.`)
  const at = `"${br.name}" (דור ${br.generation})`
  if (br.state === 'not_child') return done('not_child', `${at} נרשם כילד של החתם סופר, ואינו בין ילדיו שבספרים.`)
  if (br.state === 'beyond') {
    return done('anchored', `השרשרת מזוהה בספרים עד ${anchor.name} (דור ${anchor.gen}). הספרים אינם מפרטים את ילדיו, ולכן מ-${at} ומטה ההוכחה היא מסמכי המשפחה.`)
  }
  if (br.decision === 'yes') return done('yes_decided', `${at} אינו ברשימת הילדים שבספר תחת ${anchor.name}, אך אושר בהכרעה.`)
  if (br.decision === 'no') return done('wrong', `${at} הוכרע כטעות ברישום: אינו מילדי ${anchor.name}.`)
  if (br.decision === 'later') return done('inquiry', `${at} נמצא בבירור: עוד לא הוכרע אם הוא מילדי ${anchor.name}.`)
  return done('open', br.state === 'not_listed'
    ? `${at} נרשם תחת ${anchor.name}, אך אינו בין הילדים שבספר, והרשימה שם מלאה.`
    : `${at} נרשם תחת ${anchor.name}. בספר נזכרים רק חלק מהילדים, והשם אינו ביניהם.`)
}

export { findRootNode }
