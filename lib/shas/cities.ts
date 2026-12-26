// עיר המגורים בחלוקת הש"ס: רק מתוך רשימה אחת, בכל הערוצים (טלפון, נדרים, מסך הניהול).
// מ. מ. שמרלר (22.12, 27.12): בלי זה אי אפשר לפלח נרשמים לפי עיר.
// ⚠️ רשימת משרד הפנים מאוחדת משני מאגרים, ולכן יש בה כפילויות ("כפר חבד" / "כפר חב"ד",
//    "כנרת (קבוצה)" / "כנרת )קבוצה("). כאן כל יישוב מופיע פעם אחת, באיות קבוע.
import type { SupabaseClient } from '@supabase/supabase-js'
import { getCities } from '@/lib/govData'

export const CITY_NOT_IN_LIST = 'יש לבחור עיר מתוך הרשימה'

export const cityKey = (v: unknown): string => String(v ?? '')
  .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
  .replace(/["'׳״`]/g, '')
  .replace(/[()\-–—]/g, ' ')
  .replace(/(^|\s)קריית(?=\s)/g, '$1קרית')
  .replace(/\s+/g, ' ')
  .trim()

const clean = (v: string) => v.replace(/\s+/g, ' ').trim()
// האיות שנשמר: סוגריים תקינים ואז גרשיים; השאר לפי סדר קבוע, כדי שהבחירה לא תשתנה בין קריאות
const rank = (v: string) => (/^[^(]*\)/.test(v) ? 2 : 0) + (/["״]/.test(v) ? 0 : 1)

/** הרשימה בלי כפילויות, ממוינת. */
export function uniqueCities(names: readonly string[]): string[] {
  const best = new Map<string, string>()
  for (const name of names.map(clean)) {
    const k = cityKey(name)
    if (!k) continue
    const cur = best.get(k)
    if (cur === undefined || rank(name) < rank(cur) || (rank(name) === rank(cur) && name < cur)) best.set(k, name)
  }
  return [...best.values()].sort((a, b) => a.localeCompare(b, 'he'))
}

export const shasCities = async (db: SupabaseClient): Promise<string[]> => uniqueCities(await getCities(db))

/** השם כפי שהוא ברשימה. ריק = העיר אינה ברשימה. */
export const cityFromList = (raw: unknown, cities: readonly string[]): string => {
  const k = cityKey(raw)
  return k ? cities.find((c) => cityKey(c) === k) ?? '' : ''
}

// ── זיהוי בטלפון ──
// שלמה (27.12): בטלפון נבחרת תמיד עיר שקיימת ברשימה. מה שנאמר הוא רק רמז: מציעים את הקרובות
// ביותר, המתקשר בוחר בהקשה, ואין רישום בלי עיר ואין השלמה במשרד.

/** שמות שאנשים אומרים, והיישוב נקרא ברשימה אחרת. */
const SAID_AS: Record<string, string> = {
  'קרית ספר': 'מודיעין עילית', 'נצרת עילית': 'נוף הגליל', 'טלז סטון': 'קרית יערים', 'תלז סטון': 'קרית יערים',
}

/** רשימת הבחירה בהקשה, כשהדיבור לא הובן. לפי הסדר, רק מה שקיים ברשימה הרשמית. */
const COMMON = ['בני ברק', 'ירושלים', 'בית שמש', 'אלעד', 'מודיעין עילית', 'ביתר עילית', 'אשדוד', 'פתח תקווה',
  'צפת', 'רכסים', 'חיפה', 'נתיבות', 'אופקים', 'קרית גת', 'ערד', 'טבריה', 'נתניה', 'חדרה', 'עמנואל', 'קרית יערים',
  'רחובות', 'רמת גן', 'תל אביב - יפו', 'אשקלון', 'באר שבע', 'חולון', 'לוד', 'רמלה', 'קרית מלאכי', 'נוף הגליל',
  'עפולה', 'כרמיאל', 'נהריה', 'תפרח', 'קוממיות', 'כפר חב"ד', 'ראשון לציון', 'הרצליה', 'רעננה', 'כפר סבא']
export const commonCities = (cities: readonly string[]): string[] =>
  COMMON.map((c) => cityFromList(c, cities)).filter(Boolean)

const LEAD = new Set(['אני', 'אנחנו', 'גר', 'גרה', 'גרים', 'מתגורר', 'מתגוררת', 'מתגוררים', 'העיר', 'עיר', 'בעיר', 'מהעיר', 'ישוב', 'יישוב', 'היישוב', 'ביישוב', 'זה'])
// אותיות שנשמעות אותו דבר בטלפון
const sound = (v: string) => v.replace(/ך/g, 'כ').replace(/ם/g, 'מ').replace(/ן/g, 'נ').replace(/ף/g, 'פ').replace(/ץ/g, 'צ')
  .replace(/ט/g, 'ת').replace(/ק/g, 'כ').replace(/ש/g, 'ס').replace(/[אעה]/g, '').replace(/וו?|יי?/g, (m) => m[0])

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}
const near = (a: string, b: string) => {
  const n = Math.max(a.length, b.length)
  return n ? 1 - distance(a, b) / n : 0
}

/**
 * היישובים הקרובים ביותר למה שנאמר, מהקרוב לרחוק. sure = התאמה ברורה, אפשר להציע אותה לבדה.
 * ⚠️ יש טקסט = תמיד חוזרות הצעות (גם רחוקות): המתקשר הוא שמחליט, לא המנוע.
 */
export function closestCities(text: string, cities: readonly string[], limit = 4): { names: string[]; sure: boolean } {
  const words = cityKey(text).replace(/[.,!?]/g, ' ').split(/\s+/).filter(Boolean)
  while (words.length > 1 && LEAD.has(words[0])) words.shift()
  const base = words.join(' ')
  if (!/[א-ת]{2}/.test(base)) return { names: [], sure: false }
  // "בבני ברק", "מירושלים"
  const said = [base, ...(/^[במ]/.test(base) && base.length > 4 ? [base.slice(1)] : [])].map((v) => SAID_AS[v] ?? v)
  const common = new Set(commonCities(cities))
  const scored = cities.map((name) => {
    const k = cityKey(name)
    const score = Math.max(...said.map((v, i) => {
      if (v === k) return 2 - i / 10
      const flat = near(v.replace(/ /g, ''), k.replace(/ /g, ''))
      const heard = near(sound(v).replace(/ /g, ''), sound(k).replace(/ /g, '')) * 0.97
      // "תל אביב", "ביתר": תחילת השם, או שם שלם בתוך משפט
      const part = k.startsWith(`${v} `) ? 0.93 : ` ${v} `.includes(` ${k} `) && k.length > 2 ? 0.9 : ` ${k} `.includes(` ${v} `) ? 0.8 : 0
      return Math.max(flat, heard, part) - i / 50
    }))
    return { name, score: score + (common.has(name) ? 0.05 : 0) - (/שבט/.test(name) ? 0.1 : 0) }
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'he'))
  const [first, second] = scored
  if (!first) return { names: [], sure: false }
  return { names: scored.slice(0, limit).map((x) => x.name), sure: first.score >= 1.5 || (first.score >= 0.8 && first.score - (second?.score ?? 0) >= 0.08) }
}

/** איך מקריאים את שם היישוב. */
export const spokenCity = (name: string) => name.replace(/[()]/g, ' ').replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim()
