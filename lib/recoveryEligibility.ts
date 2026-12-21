// ─────────────────────────────────────────────────────────────────────────────
// תקופת הזכאות לבית החלמה, כפי שהיא מוצגת בפורטל בתי ההחלמה.
//
// 🔴 תחילת הזכאות = יום האישור במשרד (approved_at), ולא יום הלידה.
// בית ההחלמה שאל: יולדת ששהתה אצלם לפני שאושרה, ורק אחר כך אושרה — האם מותר
// לחייב? לפי הסיכום עם בתי ההחלמה, לילה שלפני האישור אינו מחויב. לכן הם
// צריכים לראות את יום האישור, ולא רק "2 ימי זכאות".
//
// ⚠️ לילה מחוץ לזכאות מקבל *אזהרה בלבד*. הוא לא נחסם ולא יורד מהחיוב
// אוטומטית (החלטת שלמה, 21.12.2026): בית ההחלמה רואה, ומחליט.
//
// סוף הזכאות = recoveryWindowEnd (35 יום מהלידה, או התאריך שהמשרד האריך).
// ─────────────────────────────────────────────────────────────────────────────
import { HDate } from '@hebcal/core'
import { recoveryWindowEnd, type WindowAid } from './maternity'

// כל התאריכים כיום בשעון ישראל: approved_at הוא חותמת זמן, ואישור ב-00:30
// בלילה שייך ליום שאחריו ולא ליום הקודם (UTC).
const IL_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' })

/** "YYYY-MM-DD" בשעון ישראל. תאריך ISO בלי שעה עובר כמו שהוא. null לערך ריק או פגום. */
export function ilDay(v: string | Date | null | undefined): string | null {
  if (!v) return null
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = v instanceof Date ? v : new Date(v)
  if (isNaN(d.getTime())) return null
  return IL_DAY.format(d)
}

/** הפרש בימים בין שני ימי ISO (b - a). */
export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number)
  const [y2, m2, d2] = b.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000)
}

const stripNikud = (s: string) => s.replace(/־/g, ' ').replace(/[֑-ׇ]/g, '')

/** "י׳ בטבת" — היום והחודש העבריים, בלי השנה. */
export function hebDayMonth(iso: string | null): string {
  if (!iso) return ''
  const [y, m, d] = iso.split('-').map(Number)
  const parts = stripNikud(new HDate(new Date(y, m - 1, d, 12)).renderGematriya()).split(' ')
  // "י׳ טבת תשפ״ז" / "כ״ה אדר ב׳ תשפ״ז" — הכול חוץ מהשנה, ו"ב" לפני החודש
  const [day, ...rest] = parts.slice(0, -1)
  return rest.length ? `${day} ב${rest.join(' ')}` : day ?? ''
}

/** היום העברי בלבד ("י״א"), ללוח. */
export function hebDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return stripNikud(new HDate(new Date(y, m - 1, d, 12)).renderGematriya()).split(' ')[0] ?? ''
}

export interface EligibilityAid extends WindowAid {
  approved_at?: string | null
}

export interface Eligibility {
  /** יום האישור במשרד. null = רשומה ישנה בלי חותמת אישור. */
  start: string | null
  /** היום האחרון של הזכאות. */
  end: string | null
  /** הסוף נקבע ידנית במשרד (הארכה), ולא 35 יום מהלידה. */
  extended: boolean
}

export function eligibilityOf(aid: EligibilityAid): Eligibility {
  const e = recoveryWindowEnd(aid)
  return {
    start: ilDay(aid.approved_at ?? null),
    end: e ? ilDay(e) : null,
    extended: !!aid.recovery_end_override || !!(aid.six_weeks_end && aid.eligibility_extended),
  }
}

export type EligibilityTone = 'ok' | 'soon' | 'ended' | 'new'

export interface EligibilityState {
  tone: EligibilityTone
  /** התווית הראשית: "בתוקף" / "עוד 3 ימים" / "היום האחרון" / "הסתיימה" / "אושרה היום". */
  label: string
  /** ימים עד הסוף (כולל היום הזה כ-0). null כשאין סוף. */
  left: number | null
}

/** הזכאות "מסתיימת השבוע" כשנותרו עד 7 ימים. */
export const SOON_DAYS = 7

export function eligibilityState(el: Eligibility, today: string): EligibilityState {
  const left = el.end ? daysBetween(today, el.end) : null
  if (left !== null && left < 0) return { tone: 'ended', label: 'הסתיימה', left }
  if (el.start === today) return { tone: 'new', label: 'אושרה היום', left }
  if (left !== null && left <= SOON_DAYS) return { tone: 'soon', label: left === 0 ? 'היום האחרון' : `עוד ${left} ימים`, left }
  return { tone: 'ok', label: 'בתוקף', left }
}

/** הלילות שנבחרו לפני יום האישור או אחרי סוף הזכאות. */
export function nightsOutside(dates: string[], el: Eligibility): { before: string[]; after: string[] } {
  return {
    before: el.start ? dates.filter(d => d < el.start!) : [],
    after: el.end ? dates.filter(d => d > el.end!) : [],
  }
}

/** "20/12/2026" מיום ISO. */
export function fmtIsoDay(iso: string | null): string {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

/** "20/12" מיום ISO. */
export function fmtIsoShort(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${d}/${m}`
}
