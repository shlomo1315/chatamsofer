// ─────────────────────────────────────────────────────────────────────────────
// ערים במאגר מוקדי החלוקה לחגים.
//
// העיר היא טקסט חופשי בשורת המוקד (אין טבלת ערים), והשלוחה מקבצת לפי טקסט
// זהה בדיוק. לכן שני כתיבים של אותה עיר ("בית שמש" ו"בית  שמש", "פתח תקוה"
// ו"פתח-תקוה") יהפכו לשתי ערים בתפריט הטלפוני. כאן נעילת הכתיב:
// מפתח השוואה אחד, וכתיב קנוני אחד (הקיים במאגר).
// ─────────────────────────────────────────────────────────────────────────────

export interface CityCenter { id: string; city: string; name: string; region: string; is_active: boolean }

/** ניקוי רווחים כפולים בלבד — הכתיב עצמו נשמר כפי שהוקלד. */
export function tidyCity(raw: string): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim()
}

/** מפתח השוואה: בלי גרשיים, מקפים ורווחים מיותרים. */
export function cityKey(raw: string): string {
  return tidyCity(raw).replace(/["'׳״’`]/g, '').replace(/[-–־]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** הכתיב שיישמר: אם העיר כבר קיימת (באיזה כתיב שהוא) — הכתיב הקיים, אחרת הכתיב שהוקלד. */
export function canonicalCity(existing: string[], input: string): string {
  const k = cityKey(input)
  if (!k) return ''
  const hit = existing.find(c => cityKey(c) === k)
  return hit !== undefined ? hit : tidyCity(input)
}

export interface CityGroup { city: string; region: string; centers: CityCenter[]; active: number }

/** קיבוץ לפי עיר (מפתח השוואה), ממוין עברית. query מסנן לפי עיר או שם מוקד. */
export function groupByCity<T extends CityCenter>(centers: T[], query = ''): (Omit<CityGroup, 'centers'> & { centers: T[] })[] {
  const q = cityKey(query)
  const map = new Map<string, { city: string; region: string; centers: T[] }>()
  for (const c of centers) {
    const k = cityKey(c.city)
    if (q && !k.includes(q) && !cityKey(c.name).includes(q)) continue
    const g = map.get(k) ?? { city: tidyCity(c.city), region: c.region, centers: [] as T[] }
    g.centers.push(c)
    map.set(k, g)
  }
  return [...map.values()]
    .map(g => ({ ...g, active: g.centers.filter(c => c.is_active).length }))
    .sort((a, b) => a.city.localeCompare(b.city, 'he'))
}

export type RenamePlan =
  | { ok: true; ids: string[]; to: string; merged: boolean }
  | { ok: false; error: string }

/**
 * שינוי שם של עיר שלמה. מחזיר אילו שורות משתנות, או סיבה לסירוב.
 * מיזוג לעיר קיימת מותר, אבל לא אם ייווצרו שני מוקדים בשם זהה באותה עיר
 * (אילוץ הייחודיות city+name במסד).
 */
export function planRenameCity(centers: CityCenter[], from: string, to: string): RenamePlan {
  const fromKey = cityKey(from)
  const target = tidyCity(to)
  if (!fromKey || !cityKey(target)) return { ok: false, error: 'שם העיר חסר' }
  const moving = centers.filter(c => cityKey(c.city) === fromKey)
  if (!moving.length) return { ok: false, error: 'העיר לא נמצאה' }
  const others = centers.filter(c => cityKey(c.city) !== fromKey)
  const canon = canonicalCity(others.map(c => c.city), target)
  const merged = others.some(c => cityKey(c.city) === cityKey(canon))
  if (merged) {
    const taken = new Set(others.filter(c => cityKey(c.city) === cityKey(canon)).map(c => tidyCity(c.name)))
    const clash = moving.find(c => taken.has(tidyCity(c.name)))
    if (clash) return { ok: false, error: `בעיר "${canon}" כבר יש מוקד בשם "${clash.name}"` }
  }
  return { ok: true, ids: moving.map(c => c.id), to: canon, merged }
}
