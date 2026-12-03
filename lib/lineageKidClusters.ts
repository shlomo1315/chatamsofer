// ─────────────────────────────────────────────────────────────────────────────
// 🔗 הצעות מיזוג בין אחים — לפי דמיון שם, גם בכתיב שונה (03.12).
//
// הכלל המחמיר (lib/lineageDupGroups) תופס רק "אותו בעל + אותו שם משפחה" אחרי
// נרמול. בפועל המשפחות כותבות את אותו אדם כך:
//   «רבי מאיר ישעיהו ורשנר-בן חורג»
//   «רבי הר מאיר ישעיה ומרת רשנר בן חורג»
//   «רבי בנו חורגו הרב מאיר ישעיה וורעשנער»
//   «רבי מאיר ורשנר בנו החורג של הרב אביגדור בוימגרטן ומרת רחל ורשנר»
// ארבעה צמתים, אדם אחד — והכלל המחמיר רואה רק אחד מהם ככפול.
//
// כאן: מפשיטים כל שם ל"שלד" — בלי תארים, בלי מילות קשר ("בן", "בנו החורג",
// "של"), בלי שמות ההורה (שכתבו בתוך השם), ובלי אותיות אהו"י/ע שמשתנות בכתיב.
// שני אחים דומים כשחולקים לפחות 2 מילות שלד ורוב המילים של הקצר מביניהם.
//
// ⚠️ זו *הצעה* בלבד. אין כאן מיזוג אוטומטי — המנהל רואה ומחליט.
// ─────────────────────────────────────────────────────────────────────────────
import { pairKey } from './lineageDupGroups'

/** מילים שאינן חלק מזהות האדם. */
const STOP = new Set([
  'רבי', 'רב', 'הרב', 'ר', 'הר', 'הרר', 'מוהר', 'מוהרר', 'הרהג', 'הרהח', 'הגאון', 'הצדיק', 'האדמור', 'אדמור',
  'מרת', 'ומרת', 'הרבנית', 'הגברת', 'ואשתו', 'אשתו', 'זוגתו',
  'בן', 'בנו', 'הבן', 'בת', 'בתו', 'הבת', 'חתן', 'חתנו', 'החתן', 'כלה', 'כלתו',
  'חורג', 'חורגו', 'החורג', 'חורגת', 'החורגת', 'חורגתו', 'מאומץ', 'המאומץ', 'מאומצת',
  'של', 'שלו', 'לבית', 'נכד', 'נכדו', 'נכדת', 'אחיו', 'אחי', 'אח',
  'שליטא', 'זצל', 'זל', 'זצוקל', 'עה', 'היו', 'היד', 'ני', 'זיע', 'שיחי', 'שיחיו', 'תחי', 'תחיו',
])

const clean = (s: string) => String(s ?? '')
  .replace(/[֑-ׇ]/g, '')
  .replace(/\(.*?\)/g, ' ')
  .replace(/["'`´׳״“”‘’]/g, '')
  .replace(/[-–—_.,:;/\\]/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

/** שלד מילה: בלי ו' החיבור, ובלי אותיות שמשתנות בכתיב (א ה ו י ע). */
export function wordSkeleton(w: string): string {
  let x = w
  if (x.length > 2 && x.startsWith('ו') && !STOP.has(x)) x = x.slice(1)
  return x.replace(/[אהויע]/g, '').replace(/ך/g, 'כ').replace(/ם/g, 'מ').replace(/ן/g, 'נ').replace(/ף/g, 'פ').replace(/ץ/g, 'צ')
}

/** מילה בשם: הכתיב המקורי והשלד שלה. */
export interface NameToken { raw: string; sk: string }

/** מילות השם לפי הסדר (כולל חזרות), אחרי השמטת תארים, מילות קשר ושמות ההורה. */
export function nameTokens(name: string, parentName = ''): NameToken[] {
  const parentWords = new Set(
    clean(parentName).split(' ').filter(w => w && !STOP.has(w)).map(wordSkeleton).filter(s => s.length >= 2),
  )
  const out: NameToken[] = []
  for (const raw of clean(name).split(' ')) {
    if (!raw || STOP.has(raw)) continue
    const noVav = raw.length > 2 && raw.startsWith('ו') ? raw.slice(1) : raw
    if (STOP.has(noVav)) continue
    const sk = wordSkeleton(raw)
    if (sk.length < 2) continue           // "ישעיהו"/"ישעיה" → "ש"; שלד של אות אחת חלש מדי
    if (parentWords.has(sk)) continue     // "של הרב אביגדור בוימגרטן" — שם ההורה, לא של האדם
    out.push({ raw, sk })
  }
  return out
}

/** מילות השלד של שם, אחרי השמטת תארים, מילות קשר ושמות ההורה. */
export function nameSkeleton(name: string, parentName = ''): Set<string> {
  return new Set(nameTokens(name, parentName).map(t => t.sk))
}

export function nameSimilarity(a: Set<string>, b: Set<string>): { shared: number; ratio: number } {
  let shared = 0
  for (const x of a) if (b.has(x)) shared++
  const min = Math.min(a.size, b.size)
  return { shared, ratio: min ? shared / min : 0 }
}

export interface KidNode { id: string; name: string; status: string | null }

export interface KidCluster {
  key: string
  ids: string[]
}

/**
 * קבוצות אחים דומים (2+), לפי דמיון שם. זוג שהוכרע "לא אותו אדם" לא מחובר.
 * מיון: הקבוצות לפי גודל, והצמתים בתוך קבוצה לפי סדר הקלט.
 */
export function clusterSimilarKids(
  kids: KidNode[], parentName: string, notDup: Set<string> = new Set(), extraGroups: string[][] = [],
): KidCluster[] {
  // ⚠️ גם צומת שנדחה נכלל: לעתים קרובות הוא העותק הכפול של אדם שממתין (03.12,
  // "מאיר ישעיהו ורשנר" נדחה עם 4 ילדים, ועותקים שלו ממתינים).
  const live = kids
  const sk = new Map(live.map(k => [k.id, nameSkeleton(k.name, parentName)]))
  const up = new Map(live.map(k => [k.id, k.id]))
  const find = (x: string): string => { let r = x; while (up.get(r) !== r) r = up.get(r)!; up.set(x, r); return r }

  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j]
      if (notDup.has(pairKey(a.id, b.id))) continue
      const { shared, ratio } = nameSimilarity(sk.get(a.id)!, sk.get(b.id)!)
      if (shared >= 2 && ratio >= 0.6) up.set(find(a.id), find(b.id))
    }
  }

  // קבוצות הכלל המחמיר (lineageDupGroups) — תמיד בפנים, גם אם השלד שונה.
  for (const g of extraGroups) {
    const ids = g.filter(id => up.has(id))
    for (let i = 1; i < ids.length; i++) up.set(find(ids[i]), find(ids[0]))
  }

  const groups = new Map<string, string[]>()
  for (const k of live) {
    const r = find(k.id)
    groups.set(r, [...(groups.get(r) ?? []), k.id])
  }
  return [...groups.values()]
    .filter(g => g.length > 1)
    .map(ids => ({ key: [...ids].sort().join(','), ids }))
    .sort((a, b) => b.ids.length - a.ids.length)
}

/**
 * נימוק להצעת מיזוג, כמו במוקאפ: "אותו שם פרטי (מאיר) ואותו שם משפחה (ורשנר)".
 * high = דמיון גבוה: זוג שחולק 3 מילות שלד ומעלה (שם פרטי + עוד שתיים), או 4 רשומות ומעלה.
 */
export function describeCluster(names: string[], parentName = ''): { high: boolean; reason: string } {
  const toks = names.map(n => nameTokens(n, parentName))
  const sets = toks.map(t => new Set(t.map(x => x.sk)))
  let maxPair = 0
  for (let i = 0; i < sets.length; i++)
    for (let j = i + 1; j < sets.length; j++) maxPair = Math.max(maxPair, nameSimilarity(sets[i], sets[j]).shared)
  const high = maxPair >= 3 || names.length >= 4

  const count = new Map<string, number>()
  const pos = new Map<string, number>()
  const raws = new Map<string, Map<string, number>>()
  toks.forEach((t, i) => {
    for (const sk of sets[i]) count.set(sk, (count.get(sk) ?? 0) + 1)
    t.forEach((x, j) => {
      pos.set(x.sk, Math.min(pos.get(x.sk) ?? Infinity, j))
      const m = raws.get(x.sk) ?? new Map<string, number>()
      m.set(x.raw, (m.get(x.raw) ?? 0) + 1)
      raws.set(x.sk, m)
    })
  })
  // הכתיב הנפוץ ביותר (בתיקו — הראשון שנראה)
  const rawOf = (sk: string) => [...(raws.get(sk) ?? new Map<string, number>())].sort((a, b) => b[1] - a[1])[0]?.[0] ?? sk
  const shared = [...count].filter(([, c]) => c >= 2).map(([sk]) => sk)
  if (shared.length >= 2) {
    const first = [...shared].sort((a, b) => pos.get(a)! - pos.get(b)!)[0]
    const fam = shared.filter(s => s !== first)
      .sort((a, b) => count.get(b)! - count.get(a)! || pos.get(b)! - pos.get(a)!)[0]
    return { high, reason: `אותו שם פרטי (${rawOf(first)}) ואותו שם משפחה (${rawOf(fam)})` }
  }
  if (shared.length === 1) return { high, reason: `שם דומה (${rawOf(shared[0])})` }
  return { high, reason: 'אותו שם אחרי ניקוי התארים' }
}

/**
 * חיפוש שמוצא גם כתיב אחר: "קורניצער" מוצא "קורניצר", "ישעיהו ורשנר" מוצא "ישעיה רשנר".
 * כל מילה בחיפוש צריכה להופיע בשם (לפי השלד); המילה האחרונה יכולה להיות תחילת מילה (בזמן הקלדה).
 */
export function nameMatcher(query: string): (name: string) => boolean {
  const q = String(query ?? '').trim()
  if (q.length < 2) return () => false
  const qs = nameTokens(q).map(t => t.sk)
  return (name: string) => {
    if (name.includes(q)) return true
    if (!qs.length) return false
    const ns = [...nameSkeleton(name)]
    return qs.every((s, i) => ns.some(w => w === s || (i === qs.length - 1 && s.length >= 3 && w.startsWith(s))))
  }
}

/**
 * הצעות לשם נקי בחלון המיזוג: "רבי " + השם בלי תארים, בלי שם האישה ובלי "בנו החורג של…".
 * לא מציעים שם שכבר קיים כמו שהוא, ולא שם שעדיין מכיל "בנו"/"חורג".
 */
export function cleanNameSuggestions(names: string[], max = 3): string[] {
  const out: string[] = []
  for (const n of names) {
    const core = String(n ?? '').trim()
      .replace(/^((רבי|הרב|הר|ר'|ר׳|ר)\s+)+/, '')
      .split(/ ומרת | - |\(| בנו | בן חורג|-בן/)[0].trim()
    if (core.length < 2 || core.length > 40 || /בנו|חורג/.test(core)) continue
    const s = `רבי ${core}`
    if (names.some(x => String(x ?? '').trim() === s) || out.includes(s)) continue
    out.push(s)
    if (out.length >= max) break
  }
  return out
}

/** מפתח מיון "לפי שם" — השלד בלי תארים, כך שהדומים יושבים זה ליד זה. */
export function sortKey(name: string, parentName = ''): string {
  return [...nameSkeleton(name, parentName)].join(' ')
}
