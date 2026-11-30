import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { cleanDate } from '@/lib/donorReport'
import type { CellValue, SheetSpec } from '@/lib/xlsx'
import type { RateMap } from '@/lib/boiRates'
import { ALL_CHARGES_COLUMNS, ALL_CHARGES_SHEET, allChargesRows } from '@/lib/donorChargesList'

// ─────────────────────────────────────────────────────────────────────────────
// דוח חיובים לנדיב: כל קבלה שבית החלמה הגיש (recovery_receipts) היא חיוב אחד,
// בתאריך ההגשה (שעון ישראל) ובסכום הקבלה. יולדת בלי קבלות שהחיוב שלה בוצע
// (recovery_amount_status='executed') היא חיוב אחד בתאריך הביצוע ובסכום שהוזן.
// הדוח מקובץ לפי סניף (בית ההחלמה) ולפי יום, עם סכום יומי לכל סניף.
//
// 🔴 כמו דוח היולדות: רק יולדות שאושרו (status='active'), ונחשפים רק שם היולדת,
// ארבע ספרות אחרונות של ת.ז., לילות, הסבר הבית וסכום. הנעילה לבית מתבצעת בשרת.
// ─────────────────────────────────────────────────────────────────────────────

export interface DonorCharge {
  id: string
  /** YYYY-MM-DD בשעון ישראל */
  date: string
  /** HH:MM בשעון ישראל */
  time: string
  /** הסניף: בית ההחלמה שהגיש את הקבלה */
  home: string
  name: string
  idLast4: string
  amount: number
  nights: number | null
  /** הסבר בית ההחלמה לקבלה, או null */
  note: string | null
  /** true לקבלה הראשונה, false לתוספת */
  initial: boolean
}

/** בחירת תאריכים: רשימת ימים (יום אחד או כמה), או טווח רציף. */
export type DateSelection = { dates: string[] } | { from: string; to: string }

export const MAX_SELECTED_DATES = 62
export const MAX_RANGE_DAYS = 366

const DAY_MS = 86_400_000

/**
 * פענוח הבחירה מהכתובת: dates=2026-11-01,2026-11-03 או from=…&to=….
 * מחזיר null כשאין בחירה תקינה. 🔴 הגבלה על אורך, כדי שבקשה אחת לא תשלוף שנים.
 */
export function parseDateSelection(p: { dates?: string | null; from?: string | null; to?: string | null }): DateSelection | null {
  if (p.dates) {
    const list = [...new Set(p.dates.split(',').map(d => cleanDate(d)).filter((d): d is string => !!d))].sort()
    if (!list.length || list.length > MAX_SELECTED_DATES) return null
    return { dates: list }
  }
  const from = cleanDate(p.from), to = cleanDate(p.to)
  if (!from || !to || from > to) return null
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS + 1 > MAX_RANGE_DAYS) return null
  return { from, to }
}

export function selectionBounds(s: DateSelection): { first: string; last: string } {
  return 'dates' in s ? { first: s.dates[0], last: s.dates[s.dates.length - 1] } : { first: s.from, last: s.to }
}

export function inSelection(date: string, s: DateSelection): boolean {
  return 'dates' in s ? s.dates.includes(date) : date >= s.from && date <= s.to
}

const IL_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** חותמת זמן → תאריך ושעה בשעון ישראל. */
export function israelDateTime(iso: string): { date: string; time: string } | null {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  const p = Object.fromEntries(IL_PARTS.formatToParts(new Date(t)).map(x => [x.type, x.value]))
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}

/**
 * שליפת החיובים בבחירה. השליפה מהמסד בטווח רחב ביום מכל צד (הפרש השעון),
 * והסינון המדויק לפי התאריך בשעון ישראל נעשה כאן.
 * 🔴 lockedHome: קישור נעול רואה רק את הסניף שלו.
 */
const IN_CHUNK = 50

export async function loadCharges(db: SupabaseClient, sel: DateSelection, lockedHome: string | null): Promise<DonorCharge[]> {
  const { first, last } = selectionBounds(sel)
  const since = new Date(Date.parse(first) - DAY_MS).toISOString()
  const until = new Date(Date.parse(last) + 2 * DAY_MS).toISOString()
  const { rows, error } = await fetchAllRows<Record<string, unknown>>((from, to) => db
    .from('recovery_receipts')
    .select('id, home, amount, nights, note, is_initial, created_at, aid:maternity_aids(status, recovery_home, beneficiary:beneficiaries(full_name, family_name, spouse_name, id_number))')
    .gte('created_at', since)
    .lt('created_at', until)
    .order('created_at', { ascending: true })
    .range(from, to))
  if (error) throw new Error('שליפת החיובים נכשלה')

  // רוב החיובים נרשמים בלי קבלה: בית ההחלמה מזין סכום (recovery_amount) והחיוב
  // מבוצע. יולדת שיש לה קבלות כבר נספרה מהן (recovery_amount שלה = סכום הקבלות).
  const aids = await fetchAllRows<Record<string, unknown>>((from, to) => db
    .from('maternity_aids')
    .select('id, status, recovery_home, recovery_amount, recovery_nights, recovery_amount_at, beneficiary:beneficiaries(full_name, family_name, spouse_name, id_number)')
    .eq('status', 'active')
    .eq('recovery_amount_status', 'executed')
    .gte('recovery_amount_at', since)
    .lt('recovery_amount_at', until)
    .order('recovery_amount_at', { ascending: true })
    .range(from, to))
  if (aids.error) throw new Error('שליפת החיובים נכשלה')
  const ids = aids.rows.map(a => String(a.id))
  const withReceipts = new Set<string>()
  // ⚠️ בקבוצות של 50: ה-nginx שמול המסד דוחה תשובה שכותרת ה-Content-Location שלה
  // (שמחזירה את כל ה-URL) ארוכה מ-4KB. 150 מזהים הפילו את כל הדוח לנדיב.
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const { data, error: e } = await db.from('recovery_receipts').select('aid_id').in('aid_id', ids.slice(i, i + IN_CHUNK))
    if (e) throw new Error('שליפת החיובים נכשלה')
    for (const r of data ?? []) withReceipts.add(String((r as { aid_id: unknown }).aid_id))
  }
  return toCharges([...rows, ...aidsAsReceipts(aids.rows, withReceipts)], sel, lockedHome)
}

/** חיוב שבוצע בלי קבלה (סכום שבית ההחלמה הזין) → שורה במבנה של recovery_receipts. */
export function aidsAsReceipts(aids: Record<string, unknown>[], withReceipts: Set<string>): Record<string, unknown>[] {
  return aids.filter(a => !withReceipts.has(String(a.id))).map(a => ({
    id: `aid-${a.id}`,
    home: a.recovery_home,
    amount: a.recovery_amount,
    nights: a.recovery_nights,
    note: null,
    is_initial: true,
    created_at: a.recovery_amount_at,
    aid: { status: a.status, recovery_home: a.recovery_home, beneficiary: a.beneficiary },
  }))
}

type AidJoin = {
  status?: string | null
  recovery_home?: string | null
  beneficiary?: { full_name?: string | null; family_name?: string | null; spouse_name?: string | null; id_number?: string | null } | null
} | null

/** המרה וסינון של שורות המסד (טהור, לבדיקות). */
export function toCharges(rows: Record<string, unknown>[], sel: DateSelection, lockedHome: string | null): DonorCharge[] {
  const out: DonorCharge[] = []
  for (const r of rows) {
    const aid = r.aid as AidJoin
    if (!aid || aid.status !== 'active') continue
    const amount = Number(r.amount ?? 0) || 0
    if (amount <= 0) continue
    const home = String(r.home ?? '').trim() || String(aid.recovery_home ?? '').trim()
    if (!home) continue
    if (lockedHome && home !== lockedHome) continue
    const dt = israelDateTime(String(r.created_at ?? ''))
    if (!dt || !inSelection(dt.date, sel)) continue
    const b = aid.beneficiary
    const nights = Number(r.nights ?? 0) || 0
    out.push({
      id: String(r.id),
      date: dt.date,
      time: dt.time,
      home,
      name: [b?.family_name, b?.full_name || b?.spouse_name].filter(Boolean).join(' ') || '—',
      idLast4: String(b?.id_number ?? '').replace(/\D/g, '').slice(-4),
      amount,
      nights: nights > 0 ? nights : null,
      note: String(r.note ?? '').trim() || null,
      initial: r.is_initial === true,
    })
  }
  return out.sort((a, b) => a.home.localeCompare(b.home, 'he') || a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
}

/** הבתים שיש להם חיובים בבחירה, לבורר הבתים במסך */
export const chargeHomes = (charges: DonorCharge[]) => [...new Set(charges.map(c => c.home))].sort((a, b) => a.localeCompare(b, 'he'))

/**
 * סינון לפי בתים שהנדיב בחר. רשימה ריקה = כל הבתים.
 * 🔴 רץ אחרי הנעילה של loadCharges, ולכן קישור נעול לא יכול להרחיב לבית אחר.
 */
export function filterHomes(charges: DonorCharge[], homes: string[]): DonorCharge[] {
  if (!homes.length) return charges
  const set = new Set(homes)
  return charges.filter(c => set.has(c.home))
}

export interface ChargeDay { date: string; count: number; amount: number; charges: DonorCharge[] }
export interface ChargeBranch { home: string; count: number; amount: number; days: ChargeDay[] }
export interface ChargesReport { count: number; amount: number; branches: ChargeBranch[] }

/** קיבוץ לפי סניף ואז לפי יום. כל סכום מחושב מאותן שורות, ולכן הכול מסתכם. */
export function groupCharges(charges: DonorCharge[]): ChargesReport {
  const branches = new Map<string, ChargeBranch>()
  let amount = 0
  for (const c of charges) {
    amount += c.amount
    const b = branches.get(c.home) ?? { home: c.home, count: 0, amount: 0, days: [] }
    b.count++
    b.amount += c.amount
    let d = b.days.find(x => x.date === c.date)
    if (!d) { d = { date: c.date, count: 0, amount: 0, charges: [] }; b.days.push(d) }
    d.count++
    d.amount += c.amount
    d.charges.push(c)
    branches.set(c.home, b)
  }
  const list = [...branches.values()].sort((a, b) => a.home.localeCompare(b.home, 'he'))
  for (const b of list) b.days.sort((x, y) => x.date.localeCompare(y.date))
  return { count: charges.length, amount, branches: list }
}

export const heDate = (d: string) => d.split('-').reverse().join('.')

/** תיאור הבחירה לכותרת ולשם הקובץ. */
export function selectionLabel(s: DateSelection): string {
  if ('dates' in s) return s.dates.length === 1 ? heDate(s.dates[0]) : s.dates.map(heDate).join(', ')
  return s.from === s.to ? heDate(s.from) : `${heDate(s.from)} עד ${heDate(s.to)}`
}

/** כל הימים בבחירה (בטווח: כל יום בטווח), לשורות של גיליון הסיכום. */
export function selectionDays(s: DateSelection): string[] {
  if ('dates' in s) return s.dates
  const out: string[] = []
  for (let t = Date.parse(s.from); t <= Date.parse(s.to); t += DAY_MS) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

/** שם הקובץ להורדה, כמו במסך: דוח-חיובים_17.11-23.11.2026 */
export function chargesFileName(s: DateSelection): string {
  const { first, last } = selectionBounds(s)
  if (first === last) return `דוח-חיובים_${heDate(first)}`
  const from = first.slice(0, 4) === last.slice(0, 4) ? heDate(first).slice(0, 5) : heDate(first)
  return `דוח-חיובים_${from}-${heDate(last)}`
}

/**
 * גיליונות האקסל, כמו בתצוגה המקדימה במסך: "כל החיובים" (לפי תאריך, עם שער
 * יציג משוער ודולרים, ראו lib/donorChargesList), "סיכום" (שורה לכל יום, עמודה לכל
 * סניף וסה״כ ליום, ושורת סה״כ מודגשת), וגיליון לכל סניף עם החיובים, סה״כ היום
 * בשורה האחרונה של כל יום, ושורת סה״כ לסניף.
 */
export function chargesSheets(report: ChargesReport, days?: string[], rates?: RateMap | null): SheetSpec[] {
  const homes = report.branches.map(b => b.home)
  const dayList = days ?? [...new Set(report.branches.flatMap(b => b.days.map(d => d.date)))].sort()
  const cell = (b: ChargeBranch, date: string) => b.days.find(d => d.date === date)?.amount ?? 0
  const summaryRows: CellValue[][] = dayList.map(date => {
    const perHome = report.branches.map(b => cell(b, date))
    return [date, ...perHome, perHome.reduce((a, n) => a + n, 0)]
  })
  summaryRows.push(['סה״כ', ...report.branches.map(b => b.amount), report.amount])

  const list = allChargesRows(report, rates ?? null)
  const sheets: SheetSpec[] = [{
    name: ALL_CHARGES_SHEET,
    columns: ALL_CHARGES_COLUMNS,
    rows: list,
    boldRows: [list.length - 1],
  }, {
    name: 'סיכום',
    columns: [
      { header: 'תאריך', kind: 'date' },
      ...homes.map(h => ({ header: h, kind: 'number' as const })),
      { header: 'סה״כ ליום', kind: 'number' },
    ],
    rows: summaryRows,
    boldRows: [summaryRows.length - 1],
  }]

  const used = new Set([ALL_CHARGES_SHEET, 'סיכום'])
  for (const b of report.branches) {
    const rows: CellValue[][] = []
    for (const d of b.days) {
      d.charges.forEach((c, i) => rows.push([d.date, c.name, c.nights, c.amount, i === d.charges.length - 1 ? d.amount : null]))
    }
    rows.push([`סה״כ ${b.home}`, null, null, null, b.amount])

    let name = b.home.replace(/[:\\/?*[\]]/g, '-').trim().slice(0, 28) || 'סניף'
    for (let i = 2; used.has(name); i++) name = `${name.slice(0, 26)} ${i}`
    used.add(name)
    sheets.push({
      name,
      columns: [
        { header: 'תאריך', kind: 'date' }, { header: 'שם היולדת' }, { header: 'לילות', kind: 'number' },
        { header: 'סכום (₪)', kind: 'number' }, { header: 'סה״כ ליום (₪)', kind: 'number' },
      ],
      rows,
      boldRows: [rows.length - 1],
    })
  }
  return sheets
}
