import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/fetchAllRows'

// ─────────────────────────────────────────────────────────────────────────────
// פילוח חודשי של היולדות: כמה ביקשו בית החלמה, כמה ביקשו כרטיס מזון, וכמה
// כרטיסים נטענו בפועל ובאיזה סכום — לתכנון ההפקדה החודשית לנדרים.
// משמש גם את לשונית הדוחות וגם את "עוזר", כדי ששניהם יחזירו אותו מספר.
//
// 🔴 הממוצע מחושב על חודשים מלאים בלבד. החודש הנוכחי מוצג בנפרד ואינו נכנס
//    לממוצע: חודש חלקי היה מוריד אותו.
// ⚠️ שני צירי זמן שונים, בכוונה: "ביקשו" נספר לפי חודש הבקשה, "נטענו" לפי חודש
//    הטעינה, ו"חויב" לפי מועד עדכון החיוב. לכן "נטענו" יכול לעלות על "ביקשו".
// ⚠️ wants_* ריק = ביקשה (בקשות ישנות, לפני שנוספה הבחירה). בקשה שבוטלה אינה נספרת.
// ─────────────────────────────────────────────────────────────────────────────

export interface MonthlyRaw {
  status?: string | null
  birth_type?: string | null
  created_at?: string | null
  wants_food_card?: boolean | null
  wants_recovery?: boolean | null
  card_load_status?: string | null
  card_loaded_at?: string | null
  card_load_amount?: number | string | null
  recovery_amount?: number | string | null
  recovery_amount_at?: string | null
}

export interface MonthFigures {
  /** בקשות שהוגשו (בלי מבוטלות) */
  requests: number
  askedRecovery: number
  askedCard: number
  cardsLoaded: number
  cardsAmount: number
  recoveryBilled: number
  recoveryAmount: number
}
export interface MonthRow extends MonthFigures { month: string }
export interface MonthlySummary {
  /** החודשים המלאים, מהישן לחדש */
  months: MonthRow[]
  /** ממוצע לחודש מלא */
  average: MonthFigures
  total: MonthFigures
  /** החודש הנוכחי (חלקי), מחוץ לממוצע */
  current: MonthRow
}

export const MONTHLY_CHOICES = [3, 4, 5, 6, 12] as const
export const DEFAULT_MONTHS = 4

const FIELDS: (keyof MonthFigures)[] = ['requests', 'askedRecovery', 'askedCard', 'cardsLoaded', 'cardsAmount', 'recoveryBilled', 'recoveryAmount']
const zero = (): MonthFigures => ({ requests: 0, askedRecovery: 0, askedCard: 0, cardsLoaded: 0, cardsAmount: 0, recoveryBilled: 0, recoveryAmount: 0 })
const num = (v: unknown) => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0 }

const MONTH_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit' })

/** YYYY-MM לפי שעון ישראל, או ריק. */
export function israelMonth(v: string | Date | null | undefined): string {
  if (!v) return ''
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return ''
  const p = Object.fromEntries(MONTH_FMT.formatToParts(d).map(x => [x.type, x.value]))
  return `${p.year}-${p.month}`
}

/** החודש שלפני n חודשים. */
export function monthBack(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const i = y * 12 + (m - 1) - n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

export function clampMonths(v: unknown): number {
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 24) : DEFAULT_MONTHS
}

export function summarizeMonthly(rows: MonthlyRaw[], monthsBack: number, now = new Date()): MonthlySummary {
  const thisMonth = israelMonth(now)
  const buckets = new Map<string, MonthRow>()
  for (let i = monthsBack; i >= 0; i--) {
    const month = monthBack(thisMonth, i)
    buckets.set(month, { month, ...zero() })
  }

  for (const r of rows) {
    if (r.status !== 'cancelled') {
      const b = buckets.get(israelMonth(r.created_at))
      if (b) {
        b.requests++
        if (r.wants_recovery !== false && r.birth_type !== 'silent') b.askedRecovery++
        if (r.wants_food_card !== false) b.askedCard++
      }
    }
    // כסף שיצא נספר תמיד, גם אם הבקשה בוטלה אחר כך. "נפרק" = נטען ואחר כך נפרקה היתרה.
    if (r.card_load_status === 'loaded' || r.card_load_status === 'unloaded') {
      const b = buckets.get(israelMonth(r.card_loaded_at))
      if (b) { b.cardsLoaded++; b.cardsAmount += num(r.card_load_amount) }
    }
    if (r.recovery_amount != null) {
      const b = buckets.get(israelMonth(r.recovery_amount_at))
      if (b) { b.recoveryBilled++; b.recoveryAmount += num(r.recovery_amount) }
    }
  }

  const all = [...buckets.values()]
  const current = all.pop()!
  const total = zero()
  for (const m of all) for (const f of FIELDS) total[f] += m[f]
  const average = zero()
  for (const f of FIELDS) average[f] = all.length ? Math.round((total[f] / all.length) * 10) / 10 : 0
  return { months: all, average, total, current }
}

/** שליפה בדפים (מעל 1000 יולדות) וסיכום. */
export async function loadMonthlySummary(db: SupabaseClient, monthsBack: number, now = new Date()): Promise<MonthlySummary> {
  const { rows, error } = await fetchAllRows<MonthlyRaw>((from, to) => db
    .from('maternity_aids')
    .select('id, status, birth_type, created_at, wants_food_card, wants_recovery, card_load_status, card_loaded_at, card_load_amount, recovery_amount, recovery_amount_at')
    .order('id', { ascending: true })
    .range(from, to))
  if (error) throw new Error(error)
  return summarizeMonthly(rows, monthsBack, now)
}
