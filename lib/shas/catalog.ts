// מאגר הש"ס לחלוקת הש"ס — 6 סדרים, 40 מסכתות, 2,711 דפים (סדר הדף היומי, מחזור 8 ואילך).
//
// ✅ אומת 16.12.2026 מול טבלת הדף היומי של @hebcal/learning (bavli.json + DAF_OFFSETS):
//    כל המסכתות מתחילות בדף ב, חוץ מקינים (כג), תמיד (כו) ומידות (לד), שנדפסו כהמשך של
//    המסכת שלפניהן. שקלים — 22 דפים (מהדורת וילנא, כמו בדף היומי מאז המחזור השמיני).
//    סכום הדפים = 2,711 = אורך מחזור הדף היומי.
//
// ⚠️ המפתח (key) נשמר במסד — אסור לשנות מפתח קיים. השם להצגה בלבד.
import { gematriya } from '@hebcal/core'

export type SederKey = 'zeraim' | 'moed' | 'nashim' | 'nezikin' | 'kodashim' | 'taharot'

export interface Seder { key: SederKey; name: string; digit: number }

export interface Tractate {
  key: string
  name: string
  seder: SederKey
  firstDaf: number
  lastDaf: number
}

export const SEDARIM: readonly Seder[] = [
  { key: 'zeraim', name: 'זרעים', digit: 1 },
  { key: 'moed', name: 'מועד', digit: 2 },
  { key: 'nashim', name: 'נשים', digit: 3 },
  { key: 'nezikin', name: 'נזיקין', digit: 4 },
  { key: 'kodashim', name: 'קדשים', digit: 5 },
  { key: 'taharot', name: 'טהרות', digit: 6 },
]

const t = (key: string, name: string, seder: SederKey, lastDaf: number, firstDaf = 2): Tractate =>
  ({ key, name, seder, firstDaf, lastDaf })

export const TRACTATES: readonly Tractate[] = [
  t('berachot', 'ברכות', 'zeraim', 64),

  t('shabbat', 'שבת', 'moed', 157),
  t('eruvin', 'עירובין', 'moed', 105),
  t('pesachim', 'פסחים', 'moed', 121),
  t('shekalim', 'שקלים', 'moed', 22),
  t('yoma', 'יומא', 'moed', 88),
  t('sukkah', 'סוכה', 'moed', 56),
  t('beitzah', 'ביצה', 'moed', 40),
  t('rosh_hashana', 'ראש השנה', 'moed', 35),
  t('taanit', 'תענית', 'moed', 31),
  t('megillah', 'מגילה', 'moed', 32),
  t('moed_katan', 'מועד קטן', 'moed', 29),
  t('chagigah', 'חגיגה', 'moed', 27),

  t('yevamot', 'יבמות', 'nashim', 122),
  t('ketubot', 'כתובות', 'nashim', 112),
  t('nedarim', 'נדרים', 'nashim', 91),
  t('nazir', 'נזיר', 'nashim', 66),
  t('sotah', 'סוטה', 'nashim', 49),
  t('gitin', 'גיטין', 'nashim', 90),
  t('kiddushin', 'קידושין', 'nashim', 82),

  t('bava_kamma', 'בבא קמא', 'nezikin', 119),
  t('bava_metzia', 'בבא מציעא', 'nezikin', 119),
  t('bava_batra', 'בבא בתרא', 'nezikin', 176),
  t('sanhedrin', 'סנהדרין', 'nezikin', 113),
  t('makkot', 'מכות', 'nezikin', 24),
  t('shevuot', 'שבועות', 'nezikin', 49),
  t('avodah_zarah', 'עבודה זרה', 'nezikin', 76),
  t('horayot', 'הוריות', 'nezikin', 14),

  t('zevachim', 'זבחים', 'kodashim', 120),
  t('menachot', 'מנחות', 'kodashim', 110),
  t('chullin', 'חולין', 'kodashim', 142),
  t('bechorot', 'בכורות', 'kodashim', 61),
  t('arachin', 'ערכין', 'kodashim', 34),
  t('temurah', 'תמורה', 'kodashim', 34),
  t('keritot', 'כריתות', 'kodashim', 28),
  t('meilah', 'מעילה', 'kodashim', 22),
  t('kinnim', 'קינים', 'kodashim', 25, 23),
  t('tamid', 'תמיד', 'kodashim', 33, 26),
  t('middot', 'מידות', 'kodashim', 37, 34),

  t('niddah', 'נדה', 'taharot', 73),
]

const BY_KEY = new Map(TRACTATES.map((x) => [x.key, x]))

export const tractateByKey = (key: string | null | undefined): Tractate | null => BY_KEY.get(String(key ?? '')) ?? null

export const sederByKey = (key: string | null | undefined): Seder | null => SEDARIM.find((s) => s.key === key) ?? null

export const sederByDigit = (digit: number): Seder | null => SEDARIM.find((s) => s.digit === digit) ?? null

export const tractatesOf = (seder: SederKey): Tractate[] => TRACTATES.filter((x) => x.seder === seder)

/** מספר הדפים במסכת. */
export const dafCount = (tr: Pick<Tractate, 'firstDaf' | 'lastDaf'>): number => tr.lastDaf - tr.firstDaf + 1

/** סך הדפים בש"ס — 2,711. */
export const TOTAL_DAFIM = TRACTATES.reduce((s, x) => s + dafCount(x), 0)

/** מספר דף באותיות: 2 → ב, 12 → י״ב, 157 → קנ״ז. */
export const dafLetters = (n: number): string => gematriya(n)

/** "ברכות ב–י״ב", "שבת (כל המסכת)". */
export function rangeLabel(tr: Tractate, from: number, to: number): string {
  if (from === tr.firstDaf && to === tr.lastDaf) return `${tr.name} (כל המסכת)`
  if (from === to) return `${tr.name} דף ${dafLetters(from)}`
  return `${tr.name} ${dafLetters(from)}–${dafLetters(to)}`
}
