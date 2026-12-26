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
