// ─────────────────────────────────────────────────────────────────────────────
// "מה התקלה" — הסבר למשפחה אחת: למה המערכת חושבת שסדר הדורות שלה אינו תקין.
//
// לשימוש המזכירות כשמשפחה עונה "מילאנו, הכול תקין": מה המערכת מחשבת עכשיו
// מול הקובץ המאושר, באיזה דור השרשרת נשברת, מה כתוב בעץ ומה מצופה שם,
// ומה המשפחה כבר שלחה בקישור התיקון. כולל נוסח קצר להעתקה למענה.
//
// ⚠️ אין כאן לוגיקה חדשה של תקינות: ההכרעה היא של classifyLineage (אותו שער
// שמכניס לבדיקה מעמיקה). כאן רק פורסים אותה לשורות לפי דור.
// ─────────────────────────────────────────────────────────────────────────────
import { classifyLineage, pathFromRoot, GAP_KIND_LABEL, type GapBen, type GapNode, type GapFinding } from './deepReviewGaps'
import { EARLY_DEPTH } from './lineageDeviation'
import type { ApprovedRefTreeLookup } from './lineageApprovedRef'

export interface RefRowLite { name: string; generation: number }

export interface FaultGenRow {
  generation: number
  /** מה כתוב בעץ / בשרשרת השמורה בדור הזה. ריק = אין. */
  name: string
  /** הדור שאחרי האב העמוק ביותר: המשפחה עצמה, לא אב בשרשרת. */
  isFamily: boolean
  /** null = דור שלא נבדק מול הקובץ (דור 1, או מעבר לדור 5). */
  ok: boolean | null
  /** בדור הכושל: השמות שהקובץ המאושר מכיר בדור הזה תחת ההורה שבעץ. */
  expected: string[]
}

export interface LinkAnswer {
  at: string
  status: string | null
  text: string
  chain: { generation: number; name: string }[]
}

export interface LinkInviteInfo {
  created_at: string | null
  last_used_at: string | null
  expires_at: string | null
  revoked_at: string | null
}

export interface FaultExplanation {
  ok: boolean
  finding: GapFinding | null
  label: string
  failedGeneration: number | null
  rows: FaultGenRow[]
  /** המסלול המלא שנבדק, מהחתם סופר ועד האב העמוק ביותר (rows נעצר בדור 6). */
  path: { generation: number; name: string }[]
  answers: LinkAnswer[]
  link: { sent: boolean; opened: boolean; expired: boolean } | null
  replyText: string
}

const MAX_EXPECTED = 8

function savedChain(v: unknown): { name: string; generation: number }[] {
  if (!Array.isArray(v)) return []
  return v
    .map(e => ({ name: String((e as { name?: unknown })?.name ?? '').trim(), generation: Number((e as { generation?: unknown })?.generation) }))
    .filter(e => Number.isFinite(e.generation) && e.generation >= 1)
    .sort((a, b) => a.generation - b.generation)
}

/** המסלול שהמערכת בודקת: מהעץ אם יש שיוך, אחרת מהשרשרת השמורה. */
function pathOf(ben: GapBen, byId: Map<string, GapNode>): { name: string; generation: number }[] {
  if (ben.lineage_node_id) {
    const p = pathFromRoot(ben.lineage_node_id, byId)
    if (p) return p.map(n => ({ name: n.name, generation: Number(n.generation) }))
    // מנותק: מה שאפשר להגיע אליו מלמטה, כדי שיהיה מה להראות
    const out: { name: string; generation: number }[] = []
    const seen = new Set<string>()
    let cur = byId.get(ben.lineage_node_id)
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id); out.unshift({ name: cur.name, generation: Number(cur.generation) })
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined
    }
    return out
  }
  return savedChain(ben.lineage_chain)
}

function answersOf(rows: { created_at: string; status?: string | null; payload?: unknown }[]): LinkAnswer[] {
  return rows
    .map(r => {
      const p = (r.payload ?? {}) as { text?: unknown; chain?: unknown }
      return {
        at: r.created_at,
        status: r.status ?? null,
        text: String(p.text ?? '').trim(),
        chain: savedChain(p.chain).map(e => ({ generation: e.generation, name: e.name })),
      }
    })
    .sort((a, b) => b.at.localeCompare(a.at))
}

export function explainLineageFault(input: {
  ben: GapBen
  byId: Map<string, GapNode>
  refRows: RefRowLite[]
  approved: ApprovedRefTreeLookup
  suggestions?: { created_at: string; status?: string | null; payload?: unknown }[]
  invite?: LinkInviteInfo | null
  now?: Date
}): FaultExplanation {
  const { ben, byId, refRows, approved } = input
  const finding = classifyLineage(ben, byId, approved)
  const path = pathOf(ben, byId)
  const anchorGen = path.length ? path[path.length - 1].generation : 0
  const failed = finding?.generation ?? null

  const maxGen = Math.max(EARLY_DEPTH + 1, ...path.map(p => p.generation))
  const rows: FaultGenRow[] = []
  for (let g = 1; g <= Math.min(maxGen, EARLY_DEPTH + 1); g++) {
    const here = path.find(p => p.generation === g)
    const parent = path.find(p => p.generation === g - 1)
    const checked = g >= 2 && g <= EARLY_DEPTH
    // אחרי הדור הכושל הבדיקה נעצרת, ולכן אין הכרעה עליהם
    let ok: boolean | null = null
    if (checked && !finding) ok = true
    else if (checked && failed != null) ok = g < failed ? true : g === failed ? false : null
    const expected = g === failed && parent
      ? [...new Set(refRows.filter(r => Number(r.generation) === g && approved(r.name, g, parent.name)).map(r => r.name))].slice(0, MAX_EXPECTED)
      : []
    rows.push({ generation: g, name: here?.name ?? '', isFamily: !here && g === anchorGen + 1, ok, expected })
  }

  const inv = input.invite ?? null
  const now = (input.now ?? new Date()).getTime()
  const link = inv ? {
    sent: true,
    opened: !!inv.last_used_at,
    expired: !!inv.revoked_at || (!!inv.expires_at && Date.parse(inv.expires_at) < now),
  } : null

  const label = finding ? GAP_KIND_LABEL[finding.kind] : 'סדר הדורות תקין כעת מול הקובץ המאושר'
  return {
    ok: !finding,
    finding,
    label,
    failedGeneration: failed,
    rows,
    path,
    answers: answersOf(input.suggestions ?? []),
    link,
    replyText: replyTextOf(finding, rows, failed),
  }
}

/** נוסח קצר למענה למשפחה. */
function replyTextOf(finding: GapFinding | null, rows: FaultGenRow[], failed: number | null): string {
  if (!finding) {
    return 'שלום רב,\nבדקנו שוב את סדר הדורות שלכם, והוא תקין כעת מול הרשימה המאושרת. התיק יועבר לאישור ראשוני.\nבברכה, איגוד צאצאי החתם סופר'
  }
  const bad = failed != null ? rows.find(r => r.generation === failed) : undefined
  const parent = failed != null ? rows.find(r => r.generation === failed - 1) : undefined
  let body: string
  if (finding.kind === 'too_shallow') {
    body = `לפי מה שנרשם, המשפחה שלכם יושבת בדור ${failed}, כלומר בתוך חמשת הדורות הראשונים מהחתם סופר. כנראה חסרים דורות בין האב האחרון שבחרתם לבין המשפחה.`
  } else if (finding.kind === 'gen_gap') {
    body = 'בשרשרת שנרשמה חסרים דורות בין אחד הדורות לאביו.'
  } else if (finding.kind === 'no_lineage') {
    body = 'לא נרשם אצלנו סדר דורות כלל.'
  } else if (finding.kind === 'broken_node') {
    body = 'השרשרת שנרשמה אינה מגיעה עד החתם סופר.'
  } else if (bad && !bad.name) {
    body = `בדור ${failed} לא נרשם שם${parent?.name ? ` (אחרי ${parent.name})` : ''}.`
  } else {
    body = `בדור ${failed} נרשם "${bad?.name ?? finding.detail}"${parent?.name ? ` כבן של ${parent.name}` : ''}, והשם הזה אינו מופיע ברשימה המאושרת במקום הזה.`
    if (bad?.expected.length) body += `\nברשימה המאושרת מופיעים בדור הזה: ${bad.expected.join(', ')}.`
  }
  return `שלום רב,\nבדקנו את סדר הדורות שלכם. ${body}\nנא לתקן בקישור שנשלח אליכם, או להשיב למייל זה עם סדר הדורות המלא מהחתם סופר ועד אליכם.\nבברכה, איגוד צאצאי החתם סופר`
}
