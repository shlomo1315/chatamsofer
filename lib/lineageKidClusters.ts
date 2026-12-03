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

/** מילות השלד של שם, אחרי השמטת תארים, מילות קשר ושמות ההורה. */
export function nameSkeleton(name: string, parentName = ''): Set<string> {
  const parentWords = new Set(
    clean(parentName).split(' ').filter(w => w && !STOP.has(w)).map(wordSkeleton).filter(s => s.length >= 2),
  )
  const out = new Set<string>()
  for (const raw of clean(name).split(' ')) {
    if (!raw || STOP.has(raw)) continue
    const noVav = raw.length > 2 && raw.startsWith('ו') ? raw.slice(1) : raw
    if (STOP.has(noVav)) continue
    const sk = wordSkeleton(raw)
    if (sk.length < 2) continue           // "ישעיה" → "שה" נשאר; שלד של אות אחת חלש מדי
    if (parentWords.has(sk)) continue     // "של הרב אביגדור בוימגרטן" — שם ההורה, לא של האדם
    out.add(sk)
  }
  return out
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

/** מפתח מיון "לפי שם" — השלד בלי תארים, כך שהדומים יושבים זה ליד זה. */
export function sortKey(name: string, parentName = ''): string {
  return [...nameSkeleton(name, parentName)].join(' ')
}
