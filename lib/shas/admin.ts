// חלוקת הש"ס — עזרים טהורים למסך הניהול (חיפוש, רשימת בודקים, מפת דפים). בלי מסד, בטוח ללקוח.
import { cleanIdNumber, cleanPhone, isValidPhone, type ShasSource } from './data'
import type { Tractate } from './catalog'

export const SOURCE_LABEL: Record<ShasSource, string> = { phone: 'טלפון', nedarim: 'נדרים', admin: 'ידני' }

export const sourceLabel = (s: string | null | undefined): string =>
  (s && SOURCE_LABEL[s as ShasSource]) || '—'

/**
 * רשימת בודקים מתיבת טקסט: שורה (או פסיק) לכל ת"ז או טלפון.
 * נשמרות ספרות בלבד, בלי כפילויות. שורה שאינה ת"ז תקינה ואינה טלפון תקין חוזרת ב-invalid.
 */
export function parseTesters(text: string): { testers: string[]; invalid: string[] } {
  const testers: string[] = []
  const invalid: string[] = []
  for (const raw of String(text ?? '').split(/[\n,;]+/)) {
    const line = raw.trim()
    if (!line) continue
    // isAllowed משווה כל ערך גם כת"ז וגם כטלפון (אחרי נרמול), ולכן נשמרות הספרות כמו שהן
    const d = line.replace(/\D/g, '')
    const ok = !!d && (!!cleanIdNumber(d) || isValidPhone(cleanPhone(d)))
    if (!ok) { invalid.push(line); continue }
    const value = d.startsWith('972') ? cleanPhone(d) : d
    if (!testers.includes(value)) testers.push(value)
  }
  return { testers: testers.slice(0, 100), invalid }
}

export interface SearchableLearner {
  full_name: string | null
  id_number: string
  phone: string | null
  city: string | null
}

const norm = (s: string) => s.replace(/["'״׳]/g, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** חיפוש לומד: שם או עיר (טקסט), ת"ז או טלפון (ספרות, גם בלי 0 מוביל או עם 972). */
export function matchesLearner(l: SearchableLearner, query: string): boolean {
  const q = norm(query)
  if (!q) return true
  const text = norm(`${l.full_name ?? ''} ${l.city ?? ''}`)
  if (text.includes(q)) return true
  const d = q.replace(/\D/g, '')
  if (d.length < 3 || d.length !== q.replace(/[\s-]/g, '').length) return false
  const phone = l.phone ?? ''
  const d0 = d.replace(/^972/, '').replace(/^0/, '')
  return l.id_number.includes(d) || l.id_number.replace(/^0+/, '').includes(d) ||
    phone.includes(d) || (d0.length >= 3 && phone.includes(d0))
}

/** מי לקח כל דף במסכת: מפה מדף → השורה (ההתחייבות) שמכסה אותו. */
export function dafOwners<T extends { from_daf: number; to_daf: number }>(
  tr: Pick<Tractate, 'firstDaf' | 'lastDaf'>, rows: readonly T[],
): Map<number, T> {
  const out = new Map<number, T>()
  for (const r of rows) {
    for (let d = Math.max(r.from_daf, tr.firstDaf); d <= Math.min(r.to_daf, tr.lastDaf); d++) {
      if (!out.has(d)) out.set(d, r)
    }
  }
  return out
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)

/** אחוז מעוגל לספרה אחת: 1234/2711 → 45.5. */
export const percent = (part: number, total: number): number =>
  total > 0 ? Math.round((part / total) * 1000) / 10 : 0
