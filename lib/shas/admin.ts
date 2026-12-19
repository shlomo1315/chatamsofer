// חלוקת הש"ס — עזרים טהורים למסך הניהול (חיפוש, רשימת בודקים, מפת דפים). בלי מסד, בטוח ללקוח.
import { cleanIdNumber, cleanPhone, isValidPhone, type ShasSource } from './data'
import { dafLetters, type Tractate } from './catalog'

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

// ── לוח הש"ס: "מסכת ודפיה" (מוקאפ שאושר 20.12) — על כל דף כתוב במפורש פנוי, או נלקח ועל ידי מי ──

export type TractateState = 'empty' | 'partial' | 'done'

export const tractateState = (c: { taken: number; total: number }): TractateState =>
  c.taken <= 0 ? 'empty' : c.taken >= c.total ? 'done' : 'partial'

/** אות הדף בלי גרשיים, לריבוע הדף: 12 → "יב". */
export const dafPlain = (n: number): string => dafLetters(n).replace(/[׳״'"]/g, '')

/** "ב׳–כ״ה" או "ל׳". */
export const rangeText = (from: number, to: number): string =>
  from === to ? dafLetters(from) : `${dafLetters(from)}–${dafLetters(to)}`

/** הדפים הפנויים במילים: "ב׳–כ״ה · כ״ח–מ״ב · ועוד 3". */
export function freeRangesText(free: readonly { from: number; to: number }[], max = Infinity): string {
  const shown = free.slice(0, max).map((r) => rangeText(r.from, r.to)).join(' · ')
  return free.length > max ? `${shown} · ועוד ${free.length - max}` : shown
}

/** שם קצר לריבוע הדף: "משה כהן" → "מ׳ כהן". */
export function shortName(name: string | null | undefined): string {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length < 2) return parts[0] ?? 'ללא שם'
  return `${parts[0][0]}׳ ${parts.slice(1).join(' ')}`
}

/** "לפני 5 דק׳", "לפני שעתיים", "אתמול", "לפני 4 ימים". */
export function timeAgo(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '—'
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return '—'
  const m = Math.floor((now - t) / 60_000)
  if (m < 1) return 'עכשיו'
  if (m < 60) return `לפני ${m} דק׳`
  const h = Math.round(m / 60)
  if (h < 24) return h === 1 ? 'לפני שעה' : h === 2 ? 'לפני שעתיים' : `לפני ${h} שעות`
  const d = Math.round(h / 24)
  return d === 1 ? 'אתמול' : d === 2 ? 'שלשום' : `לפני ${d} ימים`
}

/** מספר דפים במילים: 1 → "דף אחד", 5 → "5 דפים". */
export const dafimText = (n: number): string => (n === 1 ? 'דף אחד' : `${n.toLocaleString('he-IL')} דפים`)
