import { husbandName, normalizeName } from './lineageChainDiff'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 17.12.2026 (שלמה, לפי שמרלר ו-y@) — שם בן/בת הזוג בכל דור בסדר הדורות.
// שם הדור כולל את שניהם במחרוזת אחת: "רבי משה ומרת שרה כהן" או "משה ושרה כהן".
//   • hasSpouseName  — האם בשם יש כבר בן/בת זוג.
//   • addsSpouseOnly — האם שינוי השם רק *מוסיף* בן/בת זוג (ואולי שם משפחה), ושם
//     הבעל נשאר בדיוק כפי שהיה. שינוי כזה מותר גם בדור קיים בעץ שמשותף למשפחות
//     אחרות (צוות בלי עריכת עץ, וגם המשפחה עצמה) — הוא אינו משנה את הייחוס.
//   • spouseGaps     — אילו דורות חסר בהם השם: ההורים והסבים (חובה) והשאר (תזכורת).
// ─────────────────────────────────────────────────────────────────────────────

const JOIN = /\s(ומרת|ואשתו|ורעייתו|ואשת|אשת)\s/

const words = (n: string) => normalizeName(n).split(' ').filter(Boolean)

/** "משה ושרה כהן" — מילה באמצע שמתחילה בו' חיבור (לא וו, כמו וולף/ווייס). */
function vavIndex(n: string): number {
  const w = words(n)
  for (let i = 1; i < w.length - 1; i++) if (w[i].length >= 3 && w[i][0] === 'ו' && w[i][1] !== 'ו') return i
  return -1
}

// 🔴 20.12: צומת של אשה ("מרת גיטל קורניצר / שפיצר") — בת החתם סופר או צאצאית.
// אין לה "בן זוג" להוסיף במחרוזת: משפחה שהטופס ביקש ממנה להשלים כתבה "ומרת גיטל",
// husbandName חתך את "מרת" משני הצדדים, addsSpouseOnly ראה "אותו בעל" והשם נכתב
// לצומת המשותף בדור 2 ⇒ 244 משפחות קיבלו "מרת גיטל קורניצר / שפיצר ומרת גיטל".
const WOMAN_ONLY = /^(מרת|הרבנית|הצדקנית)\s/

/** שם של אשה לבדה — "מרת ..." / "הרבנית ...". נחשב שלם, בלי בן זוג להשלים. */
export function isWomanOnlyName(name: string | null | undefined): boolean {
  return WOMAN_ONLY.test(normalizeName(name))
}

export function hasSpouseName(name: string | null | undefined): boolean {
  const s = ` ${normalizeName(name)} `
  return JOIN.test(s) || vavIndex(String(name ?? '')) !== -1
}

/** שם הבעל (ושם המשפחה) בלבד, בלי בן/בת הזוג. */
function baseName(name: string): string {
  const s = normalizeName(name)
  if (JOIN.test(` ${s} `)) return husbandName(s.replace(/\s(ואשת|אשת)\s/, ' ומרת '))
  const i = vavIndex(s)
  if (i === -1) return husbandName(s)
  const w = words(s)
  return husbandName([...w.slice(0, i), w[w.length - 1]].join(' '))
}

export function addsSpouseOnly(oldName: string | null | undefined, newName: string | null | undefined): boolean {
  const before = normalizeName(oldName), after = normalizeName(newName)
  if (!before || !after || before === after) return false
  if (isWomanOnlyName(before)) return false
  if (hasSpouseName(before) || !hasSpouseName(after)) return false
  const a = baseName(before), b = baseName(after)
  if (!a || !b) return false
  // שם הבעל זהה; מותר להוסיף שם משפחה אחד בסוף ("רבי משה" → "רבי משה ומרת שרה כהן")
  return b === a || (b.startsWith(`${a} `) && !b.slice(a.length + 1).includes(' '))
}

export type GenColor = 'green' | 'orange' | 'red'

/**
 * הדורות שחסר בהם שם בן/בת הזוג. רק דורות שאינם ירוקים (מאושרים).
 *   required — ההורים והסבים (דור אחד ושניים מעל הנרשם): אי אפשר לשלוח בלעדיהם.
 *   nudge    — דורות קודמים יותר (מדור 2): תזכורת בלבד.
 * דור 1 (החתם סופר) ודור הנרשם עצמו אינם נבדקים.
 */
export function spouseGaps(
  chain: { generation?: number | null; name?: string | null }[] | null | undefined,
  colors: Record<number, GenColor | null | undefined> = {},
): { required: number[]; nudge: number[] } {
  const rows = (chain ?? []).filter(g => Number(g.generation) > 0 && String(g.name ?? '').trim())
  if (!rows.length) return { required: [], nudge: [] }
  const self = Math.max(...rows.map(g => Number(g.generation)))
  const required: number[] = [], nudge: number[] = []
  for (const g of rows) {
    const gen = Number(g.generation)
    if (gen <= 1 || gen >= self) continue
    if (colors[gen] === 'green') continue
    if (hasSpouseName(g.name) || isWomanOnlyName(g.name)) continue
    ;(gen >= self - 2 ? required : nudge).push(gen)
  }
  return { required: required.sort((x, y) => y - x), nudge: nudge.sort((x, y) => y - x) }
}

/** נוסח אחד לחלון ולשגיאה: "בדור 7 ובדור 6". */
export function gensText(gens: number[]): string {
  const g = gens.map(n => `דור ${n}`)
  return g.length <= 1 ? (g[0] ?? '') : `${g.slice(0, -1).join(', ')} וב${g[g.length - 1]}`
}
