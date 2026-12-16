// כללי חלוקת הש"ס — לוגיקה טהורה (בלי מסד), משותפת לטלפון, לנדרים ולמסך הניהול.
import { HDate, months, gematriya } from '@hebcal/core'
import { dafCount, tractateByKey, type Tractate } from './catalog'

export type DafRange = { from: number; to: number }

export type RangeCheck =
  | { ok: true; tractate: Tractate; from: number; to: number }
  | { ok: false; error: string }

/**
 * בדיקת בחירה: מסכת קיימת, ושני הדפים בתוך המסכת. בלי from/to = המסכת כולה.
 * דוגמה: ברכות היא ב–סד, ולכן "מדף 1" או "עד דף 70" נדחים.
 */
export function checkRange(tractateKey: unknown, fromRaw?: unknown, toRaw?: unknown): RangeCheck {
  const tr = tractateByKey(typeof tractateKey === 'string' ? tractateKey.trim() : '')
  if (!tr) return { ok: false, error: 'מסכת לא מוכרת' }
  const empty = (v: unknown) => v === undefined || v === null || String(v).trim() === ''
  if (empty(fromRaw) && empty(toRaw)) return { ok: true, tractate: tr, from: tr.firstDaf, to: tr.lastDaf }
  const from = Number(String(fromRaw ?? '').trim())
  const to = empty(toRaw) ? from : Number(String(toRaw).trim())
  if (!Number.isInteger(from) || !Number.isInteger(to)) return { ok: false, error: 'מספר דף לא תקין' }
  if (from < tr.firstDaf || from > tr.lastDaf || to < tr.firstDaf || to > tr.lastDaf) {
    return { ok: false, error: `במסכת ${tr.name} יש דפים ${tr.firstDaf} עד ${tr.lastDaf} בלבד` }
  }
  if (from > to) return { ok: false, error: 'הדף הראשון גדול מהדף האחרון' }
  return { ok: true, tractate: tr, from, to }
}

/** איחוד טווחים חופפים או צמודים, ממוינים. */
export function mergeRanges(ranges: readonly DafRange[]): DafRange[] {
  const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to)
  const out: DafRange[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r.from <= last.to + 1) last.to = Math.max(last.to, r.to)
    else out.push({ ...r })
  }
  return out
}

/** הדפים הפנויים במסכת, כטווחים רצופים. */
export function freeSegments(tr: Pick<Tractate, 'firstDaf' | 'lastDaf'>, taken: readonly DafRange[]): DafRange[] {
  const out: DafRange[] = []
  let cur = tr.firstDaf
  for (const r of mergeRanges(taken)) {
    if (r.to < tr.firstDaf || r.from > tr.lastDaf) continue
    if (r.from > cur) out.push({ from: cur, to: Math.min(r.from - 1, tr.lastDaf) })
    cur = Math.max(cur, r.to + 1)
  }
  if (cur <= tr.lastDaf) out.push({ from: cur, to: tr.lastDaf })
  return out
}

/** האם כל הטווח פנוי. */
export const isRangeFree = (range: DafRange, taken: readonly DafRange[]): boolean =>
  !taken.some((r) => r.from <= range.to && r.to >= range.from)

/** מספר הדפים שנלקחו במסכת (בלי לספור חפיפה פעמיים). */
export function takenCount(tr: Pick<Tractate, 'firstDaf' | 'lastDaf'>, taken: readonly DafRange[]): number {
  return dafCount(tr) - freeSegments(tr, taken).reduce((s, r) => s + r.to - r.from + 1, 0)
}

// ── מחזור: עד היארצייט של החתם סופר, כ"ה בתשרי ──

export type CycleInfo = { hebrewYear: number; label: string; yahrzeitIso: string }

const isoOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * המחזור הנוכחי: היארצייט הקרוב (כולל היום עצמו). אחרי כ"ה בתשרי עוברים לשנה הבאה.
 * דוגמה: 16.12.2026 (כסלו תשפ"ז) → כ"ה תשרי תשפ"ח.
 */
export function currentCycle(today: Date = new Date()): CycleInfo {
  const h = new HDate(today)
  let year = h.getFullYear()
  const yahrzeitOf = (y: number) => new HDate(25, months.TISHREI, y)
  if (h.deltaDays(yahrzeitOf(year)) > 0) year += 1
  return {
    hebrewYear: year,
    label: gematriya(year % 1000),
    yahrzeitIso: isoOf(yahrzeitOf(year).greg()),
  }
}
