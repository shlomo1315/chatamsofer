// ─────────────────────────────────────────────────────────────────────────────
// תפריט הערים בשלוחה — לפי מספרי עיר קבועים.
//
// 🔴 למה לא לפי מיקום ברשימה: המספר מתפרסם למשפחות מראש ("אלעד — 7").
// אילו היה נגזר מהמיקום, סגירת עיר אחת הייתה מזיזה את כל המספרים
// שאחריה, ומי שכבר יודע את המספר שלו היה מגיע למוקד של עיר אחרת.
//
// ⚠️ המספר יושב ב-sort_order של holiday_centers — אותו ערך לכל המוקדים
// שבאותה עיר, בדיוק כפי שהוא ברשימת המוקדים.
//
// ⚠️ שכבת ה"אזור" (REGIONS) נעקפת כאן במכוון: מתוך 18 הערים, 15 הן
// מוקד יחיד, ושכבת אזור הייתה מוסיפה להן הקשה בלי שום תועלת.
// ─────────────────────────────────────────────────────────────────────────────

import type { CenterRow } from './holidayCenterPick'

export interface CityEntry {
  /** מספר העיר כפי שהוא מוקרא ומתפרסם. */
  number: number
  city: string
  centers: CenterRow[]
}

/** מקבץ את המוקדים לערים, ממוין לפי מספר העיר. */
export function citiesByNumber(centers: CenterRow[]): CityEntry[] {
  const byCity = new Map<string, CityEntry>()
  for (const c of centers) {
    const existing = byCity.get(c.city)
    if (existing) { existing.centers.push(c); continue }
    byCity.set(c.city, { number: c.sort_order, city: c.city, centers: [c] })
  }
  // 🔴 עיר בלי מספר תקין (0, ריק) או עם מספר שכבר תפוס לעיר אחרת מקבלת מספר
  // רץ אחרי המספר הגבוה ביותר. בלי זה, כשכל המוקדים נשמרו עם 0 (2.12.2026),
  // השלוחה הקריאה "לכל עיר הקישו 0" — והקשה 0 נדחית, כך שאיש לא יכול לבחור.
  const used = new Set<number>()
  const missing: CityEntry[] = []
  for (const e of byCity.values()) {
    if (Number.isInteger(e.number) && e.number >= 1 && !used.has(e.number)) used.add(e.number)
    else missing.push(e)
  }
  let next = Math.max(0, ...used)
  // 🔴 יותר מ-9 ערים: המספור האוטומטי מתחיל ב-10, כך שכל המספרים דו-ספרתיים.
  // עם 1–18 המתקשר שהקיש 1 חיכה לספרה שנייה (אולי 10–18?) ונשאר בשקט (2.12.2026).
  // באורך אחיד הקו קולט בדיוק 2 ספרות ומתקדם מיד.
  if (byCity.size > 9) next = Math.max(next, 9)
  for (const e of missing.sort((a, b) => a.city.localeCompare(b.city, 'he'))) e.number = ++next
  // ⚠️ ממוין לפי המספר ולא לפי סדר ההגעה: ההקראה חייבת לעלות 1,2,3,
  // אחרת המתקשר שומע רשימה שנשמעת אקראית ומתקשה לעקוב.
  return [...byCity.values()].sort((a, b) => a.number - b.number)
}

/**
 * מאתר עיר לפי ההקשה.
 *
 * 🔴 מחפש לפי הערך ולא לפי אינדקס — זה כל ההבדל. הקשה 7 מגיעה לעיר
 * שמספרה 7, גם אם היא הרביעית ברשימה.
 */
export function findCityByNumber(centers: CenterRow[], tapped: string | undefined): CityEntry | null {
  const n = Number(String(tapped ?? '').trim())
  // ⚠️ אפס ולא-מספר נדחים במפורש: בלי זה Number('') = 0 היה מתפרש
  // כהקשה תקינה ומחזיר עיר שרירותית.
  if (!Number.isInteger(n) || n <= 0) return null
  return citiesByNumber(centers).find(c => c.number === n) ?? null
}

/** ברירות המחדל של שורת הרשימה. הנוסח נערך במפת הטלפון (ask_city_item / ask_center_item). */
export const CITY_ITEM_DEFAULT = 'ל{city} הקישו {number}'
export const CENTER_ITEM_DEFAULT = 'ל{center} הקישו {number}'

/** ממלא שורה בודדת: {city} / {center} ו-{number}. */
export function fillItem(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : '')).replace(/\s+/g, ' ').trim()
}

/** נוסח ההקראה — "לירושלים הקישו 1, לבני ברק הקישו 2…" */
export function cityMenuText(cities: CityEntry[], template = CITY_ITEM_DEFAULT): string {
  return cities.map(c => fillItem(template, { city: c.city, number: c.number })).join(' ')
}
