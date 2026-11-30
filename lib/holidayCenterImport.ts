// ─────────────────────────────────────────────────────────────────────────────
// ייבוא מוקדי החלוקה לחגים מקובץ אקסל — פענוח טהור.
//
// 🔴 סדר השורות בקובץ הוא סדר ההשמעה בשלוחה. sort_order הוא מספר העיר
// שמוקרא ומוקש בטלפון ("לירושלים הקישו 1", ראו lib/holidayCityMenu.ts):
// עיר מקבלת מספר רץ לפי הופעתה הראשונה בקובץ, וכל מוקדיה אותו מספר.
//
// ⚠️ אין כאן גישה למסד — הקורא מקבל שורות גולמיות ומחזיר מוקדים ושגיאות.
// ─────────────────────────────────────────────────────────────────────────────
import { REGIONS, type RegionKey } from './holidayCenterPick'

export type CenterField = 'city' | 'name' | 'address' | 'phone' | 'hours' | 'region' | 'capacity'

const HEADER_ALIASES: Record<CenterField, string[]> = {
  city: ['עיר', 'ישוב', 'יישוב', 'city'],
  name: ['שם המוקד', 'שם מוקד', 'מוקד', 'שם', 'name', 'center'],
  address: ['כתובת', 'כתובת המוקד', 'address'],
  phone: ['טלפון', 'טלפון המוקד', 'טל', 'phone'],
  hours: ['שעות', 'שעות פעילות', 'שעות חלוקה', 'זמני חלוקה', 'hours'],
  region: ['אזור', 'איזור', 'region'],
  capacity: ['קיבולת', 'מכסה', 'מקסימום', 'capacity'],
}

const REQUIRED: CenterField[] = ['city', 'name']

/** הכותרות בתבנית להורדה, לפי הסדר. */
export const CENTER_TEMPLATE_HEADERS: { field: CenterField; label: string; required: boolean; hint: string }[] = [
  { field: 'city', label: 'עיר', required: true, hint: 'כפי שתושמע בשלוחה' },
  { field: 'name', label: 'שם המוקד', required: true, hint: 'שם קצר וברור' },
  { field: 'address', label: 'כתובת', required: false, hint: 'מודפסת על השובר' },
  { field: 'hours', label: 'שעות', required: false, hint: 'מודפסות על השובר' },
  { field: 'phone', label: 'טלפון', required: false, hint: 'טלפון המוקד' },
  { field: 'region', label: 'אזור', required: false, hint: 'ירושלים / מרכז / צפון / דרום. ריק = מרכז' },
  { field: 'capacity', label: 'קיבולת', required: false, hint: 'מספר משפחות מרבי. ריק = ללא הגבלה' },
]

export function normalizeHeader(raw: string): string {
  return String(raw ?? '')
    .replace(/[‎‏‪-‮]/g, '')
    .replace(/["'״׳*:.()]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export function matchCenterHeader(raw: string): CenterField | null {
  const h = normalizeHeader(raw)
  if (!h) return null
  for (const [field, aliases] of Object.entries(HEADER_ALIASES) as [CenterField, string[]][]) {
    if (aliases.some(a => normalizeHeader(a) === h)) return field
  }
  return null
}

/** אזור בעברית או באנגלית → מפתח. ריק → null (המקבל מחליט). לא מזוהה → 'invalid'. */
export function parseRegion(v: unknown): RegionKey | null | 'invalid' {
  const s = normalizeHeader(String(v ?? ''))
  if (!s) return null
  if ((Object.keys(REGIONS) as RegionKey[]).includes(s as RegionKey)) return s as RegionKey
  if (s.includes('ירושלים')) return 'jerusalem'
  if (s.includes('מרכז')) return 'center'
  if (s.includes('צפון')) return 'north'
  if (s.includes('דרום')) return 'south'
  return 'invalid'
}

export interface ParsedCenter {
  /** מספר השורה בקובץ (1-based), להצגת שגיאות. */
  row: number
  city: string
  name: string
  address: string | null
  phone: string | null
  hours: string | null
  /** null = לא צוין בקובץ (מוקד קיים שומר את האזור שלו; חדש מקבל 'center'). */
  region: RegionKey | null
  /** undefined = העמודה לא קיימת/ריקה (לא נוגעים); null = ללא הגבלה. */
  capacity: number | null | undefined
  sort_order: number
}

export interface CenterRowError { row: number; message: string }

export interface CenterImportResult {
  centers: ParsedCenter[]
  errors: CenterRowError[]
  missingColumns: CenterField[]
  /** שורות כפולות (אותה עיר + שם) — נשמרת הראשונה. */
  duplicates: string[]
}

function cleanText(v: unknown): string {
  if (v == null) return ''
  if (v instanceof Date) return v.toISOString().slice(11, 16)
  return String(v).replace(/[‎‏‪-‮]/g, '').replace(/\s+/g, ' ').trim()
}

/** ⚠️ אקסל שומר 021234567 כמספר 21234567 — מחזירים את האפס שנבלע. */
function cleanPhone(v: unknown): string | null {
  const s = cleanText(v)
  if (!s) return null
  return typeof v === 'number' && /^[1-9]\d{7,8}$/.test(s) ? `0${s}` : s
}

/** מפתח ייחודיות — זהה לאילוץ (city, name) בטבלה, בלי רגישות לרווחים. */
export const centerKey = (city: string, name: string) => `${cleanText(city)}|${cleanText(name)}`

export function parseCentersTable(rows: unknown[][]): CenterImportResult {
  // ⚠️ שורת הכותרות אינה בהכרח הראשונה — אקסל "מסודר" פותח לא פעם בכותרת
  // גדולה ("מוקדי חנוכה תשפ״ז"). מחפשים בחמש השורות הראשונות.
  let headerIdx = -1
  let map: Partial<Record<CenterField, number>> = {}
  for (let i = 0; i < Math.min(rows.length, 5); i++) {
    const m: Partial<Record<CenterField, number>> = {}
    ;(rows[i] ?? []).forEach((cell, col) => {
      const f = matchCenterHeader(cleanText(cell))
      if (f && m[f] === undefined) m[f] = col
    })
    if (m.city !== undefined && m.name !== undefined) { headerIdx = i; map = m; break }
  }

  if (headerIdx < 0) {
    return { centers: [], errors: [], missingColumns: [...REQUIRED], duplicates: [] }
  }

  const centers: ParsedCenter[] = []
  const errors: CenterRowError[] = []
  const duplicates: string[] = []
  const seen = new Set<string>()
  const cityNumbers = new Map<string, number>()
  const at = (r: unknown[], f: CenterField) => (map[f] === undefined ? undefined : r[map[f]!])

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i] ?? []
    const rowNo = i + 1
    const city = cleanText(at(r, 'city'))
    const name = cleanText(at(r, 'name'))
    const rest = (['address', 'phone', 'hours', 'region', 'capacity'] as CenterField[])
      .map(f => cleanText(at(r, f))).join('')
    if (!city && !name && !rest) continue  // שורה ריקה

    if (!city || !name) {
      errors.push({ row: rowNo, message: !city ? 'חסרה עיר' : 'חסר שם מוקד' })
      continue
    }

    const region = parseRegion(at(r, 'region'))
    if (region === 'invalid') {
      errors.push({ row: rowNo, message: `אזור לא מזוהה: "${cleanText(at(r, 'region'))}"` })
      continue
    }

    let capacity: number | null | undefined
    const capRaw = cleanText(at(r, 'capacity'))
    if (map.capacity === undefined || capRaw === '') capacity = undefined
    else if (/^(ללא|ללא הגבלה|-)$/.test(capRaw)) capacity = null
    else {
      const n = Number(capRaw.replace(/[,\s]/g, ''))
      if (!Number.isInteger(n) || n < 0) {
        errors.push({ row: rowNo, message: `קיבולת לא תקינה: "${capRaw}"` })
        continue
      }
      capacity = n
    }

    const key = centerKey(city, name)
    if (seen.has(key)) { duplicates.push(`${city} — ${name}`); continue }
    seen.add(key)
    if (!cityNumbers.has(city)) cityNumbers.set(city, cityNumbers.size + 1)

    centers.push({
      row: rowNo, city, name,
      address: cleanText(at(r, 'address')) || null,
      phone: cleanPhone(at(r, 'phone')),
      hours: cleanText(at(r, 'hours')) || null,
      region,
      capacity,
      // ⚠️ לא מיקום השורה: המספר הוא ההקשה בטלפון, ו"הקישו 10" במקום 1 שובר את התפריט.
      sort_order: cityNumbers.get(city)!,
    })
  }

  return { centers, errors, missingColumns: [], duplicates }
}
