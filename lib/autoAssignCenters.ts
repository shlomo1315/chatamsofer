import { normalizeCityName } from '@/lib/govData'

// ─────────────────────────────────────────────────────────────────────────────
// שיבוץ אוטומטי למוקד לפי עיר המגורים.
//
// 🔴 למה זה קיים: אחרי שהמועד חולף נשארות מאות משפחות בלי מוקד. אי אפשר
// להשאיר אותן בלי כרטיס בגלל שלא בחרו, ואי אפשר גם לשבץ אותן בשקט —
// לחלוקה הבאה צריך לדעת מי בחר בעצמו ומי שובץ על ידינו.
//
// לכן כל שיבוץ כאן נושא center_source='auto', שנשאר על השורה לתמיד ומבדיל
// אותה מ-'portal' / 'phone' (המשפחה בחרה) ומ-'office' (שיוך ידני נקודתי).
//
// ⚠️ פונקציה טהורה — אין כאן גישה למסד. הקורא שולף ומעביר, וכך אפשר לבדוק
// את כללי ההתאמה בלי מסד ובלי חלוקה חיה.
// ─────────────────────────────────────────────────────────────────────────────

export interface AssignCenter {
  id: string
  name: string | null
  city: string | null
  /** כמה כבר משובצים בו — קובע מיהו "המוקד הגדול" בעיר. */
  taken: number
}

export interface AssignRecipient {
  id: string
  /** עיר המגורים של המשפחה. */
  city: string | null
  source?: string | null
  deadline_extended?: boolean | null
}

export interface AssignPlanRow {
  recipientId: string
  centerId: string
  centerName: string
  city: string
}

export interface AssignPlan {
  /** מה ישובץ בפועל. */
  rows: AssignPlanRow[]
  /** לפי מוקד — לתצוגה מקדימה. */
  byCenter: { centerId: string; centerName: string; count: number; taken: number }[]
  /** אין מוקד פתוח בעיר שלהם. */
  noCenterInCity: { city: string; count: number }[]
  /** אין עיר רשומה בכרטסת — אי אפשר לשבץ, וזו תקלת נתונים ולא מקרה קצה. */
  noCity: number
  /** דולגו כי המועד שלהם עדיין פתוח. */
  skippedStillOpen: number
}

/** עיר שבה משבצים רק למוקד אחד (לפי חלק משמו), גם כשיש בה כמה. */
export const CITY_FIXED_CENTER: Record<string, string> = {
  'בני ברק': 'חזון איש',
}

/**
 * מפתח העיר של מוקד. ⚠️ "לוד - אחיסמך" / "נוף הגליל - הר יונה": שם העיר
 * לפני המקף, אחרת משפחה מלוד לא מוצאת את המוקד של עירה.
 */
export function centerCityKey(city: string | null | undefined): string {
  return normalizeCityName(String(city ?? '').split(/\s+-\s+/)[0])
}

/**
 * בונה את תוכנית השיבוץ.
 *
 * @param skipExtended כשדולקת — מדלגים על מי שהמועד המוארך שלו עדיין פתוח.
 *   ⚠️ ברירת המחדל: שיבוץ נועל את הבחירה, ולכן אין לשבץ משפחה שעוד רשאית
 *   לבחור בעצמה. ראו lib/centerDeadline.
 */
export function buildAssignPlan(
  recipients: AssignRecipient[],
  centers: AssignCenter[],
  opts: { skipExtended?: boolean; random?: () => number } = {},
): AssignPlan {
  const skipExtended = opts.skipExtended !== false
  const random = opts.random ?? Math.random

  // ── המוקדים של כל עיר ──
  //
  // 🔴 שלמה, 03.12: בעיר עם כמה מוקדים — אחד מהם באקראי (ירושלים, בית שמש,
  // מודיעין עילית). קודם הכול נשלח למוקד הגדול, ו-118 משפחות בירושלים
  // הוצפו כולן למאה שערים.
  // 🔴 עיר עם מוקד קבוע (CITY_FIXED_CENTER) — רק אליו: בני ברק → חזון איש.
  const byCity = new Map<string, AssignCenter[]>()
  for (const c of centers) {
    const key = centerCityKey(c.city)
    if (!key) continue
    const list = byCity.get(key)
    if (list) list.push(c)
    else byCity.set(key, [c])
  }
  for (const [key, list] of byCity) {
    const fixed = CITY_FIXED_CENTER[key]
    const only = fixed ? list.filter(c => (c.name ?? '').includes(fixed)) : []
    // ⚠️ סדר יציב לפי מזהה: אותו random נותן אותה תוצאה בלי קשר לסדר מהמסד.
    byCity.set(key, (only.length ? only : list).sort((a, b) => a.id.localeCompare(b.id)))
  }

  const rows: AssignPlanRow[] = []
  const perCenter = new Map<string, { name: string; count: number; taken: number }>()
  const missing = new Map<string, number>()
  let noCity = 0
  let skippedStillOpen = 0

  for (const r of recipients) {
    if (skipExtended && (r.source === 'admin' || r.deadline_extended === true)) {
      skippedStillOpen++
      continue
    }
    const key = normalizeCityName(r.city ?? '')
    if (!key) { noCity++; continue }

    const options = byCity.get(key)
    const center = options?.length
      ? options[Math.min(options.length - 1, Math.floor(random() * options.length))]
      : null
    if (!center) {
      missing.set(r.city ?? '', (missing.get(r.city ?? '') ?? 0) + 1)
      continue
    }

    const name = center.name ?? ''
    rows.push({ recipientId: r.id, centerId: center.id, centerName: name, city: r.city ?? '' })
    const e = perCenter.get(center.id)
    if (e) e.count++
    else perCenter.set(center.id, { name, count: 1, taken: center.taken })
  }

  return {
    rows,
    byCenter: [...perCenter.entries()]
      .map(([centerId, v]) => ({ centerId, centerName: v.name, count: v.count, taken: v.taken }))
      .sort((a, b) => b.count - a.count),
    noCenterInCity: [...missing.entries()]
      .map(([city, count]) => ({ city, count }))
      .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city, 'he')),
    noCity,
    skippedStillOpen,
  }
}
