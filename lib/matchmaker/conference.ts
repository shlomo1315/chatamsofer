// רישום לכנס השדכנים: סכמות אימות וסידור הנתונים לטבלה ולאקסל (משותף ל-API ולבדיקות).
import { z } from 'zod'

export const REG_COLS = 'id, call_id, phone, caller_phone, name_audio, city_audio, name_text, city_text, terms_accepted_at, created_at, updated_at, '
  + 'name_file_id, city_file_id, name_storage, city_storage, name_transcript, city_transcript, city_suggested, '
  + 'transcribed_at, transcribe_error, reviewed_at, reviewed_by, attend, attend_at, attend_via, attend_called_at'

const mobile = z.string().trim().regex(/^05\d{8}$/, 'הנייד חייב להיות עשר ספרות שמתחילות ב-05')

export const registrationPatchSchema = z.object({
  phone: mobile.optional(),
  name_text: z.string().trim().max(200).optional(),
  city_text: z.string().trim().max(200).optional(),
  /** true = אושר במשרד (שם ועיר נבדקו מול ההקלטה), false = ביטול האישור */
  approve: z.boolean().optional(),
  /** אישור השתתפות שעודכן במשרד (למשל בשיחה טלפונית): yes / no / '' לניקוי */
  attend: z.enum(['', 'yes', 'no']).optional(),
}).refine((r) => Object.values(r).some((v) => v !== undefined), { message: 'אין מה לעדכן' })

export type ConfRegistration = {
  id: string; call_id: string | null; phone: string; caller_phone: string; name_audio: string; city_audio: string
  name_text: string; city_text: string; terms_accepted_at: string; created_at: string; updated_at: string
  name_file_id: string; city_file_id: string; name_storage: string; city_storage: string
  name_transcript: string | null; city_transcript: string | null; city_suggested: string
  transcribed_at: string | null; transcribe_error: string; reviewed_at: string | null; reviewed_by: string
  attend: '' | 'yes' | 'no'; attend_at: string | null; attend_via: '' | AttendVia; attend_called_at: string | null
}

// ── אישור השתתפות (16.12) ──
export type AttendVia = 'call' | 'callback' | 'admin'
export type AttendStatus = 'yes' | 'no' | 'no_answer' | 'not_sent'

/** אישר / ביטל / נשלח ולא ענה / טרם נשלח. */
export function attendStatus(r: Pick<ConfRegistration, 'attend' | 'attend_called_at'>): AttendStatus {
  if (r.attend === 'yes') return 'yes'
  if (r.attend === 'no') return 'no'
  return r.attend_called_at ? 'no_answer' : 'not_sent'
}

export const ATTEND_LABEL: Record<AttendStatus, string> = {
  yes: 'אישר השתתפות', no: 'ביטל השתתפות', no_answer: 'לא ענה', not_sent: 'טרם נשלח',
}
export const ATTEND_VIA_LABEL: Record<AttendVia, string> = {
  call: 'בשיחה היוצאת', callback: 'בהתקשרות חזרה', admin: 'עודכן במשרד',
}

/** הקשה בשיחה → ערך לשמירה. כל מקש אחר אינו תשובה. */
export function attendFromDigit(d: unknown): 'yes' | 'no' | null {
  const v = String(d ?? '').trim()
  return v === '1' ? 'yes' : v === '2' ? 'no' : null
}

export type ConfKind = 'name' | 'city'

/** מצב השורה במסך: ממתין לתמלול → לבדיקה → אושר. תקלה = התמלול נכשל (אפשר לנסות שוב). */
export type ConfStatus = 'pending' | 'error' | 'review' | 'approved'

export function regStatus(r: Pick<ConfRegistration, 'transcribed_at' | 'transcribe_error' | 'reviewed_at'>): ConfStatus {
  if (r.reviewed_at) return 'approved'
  if (r.transcribe_error) return 'error'
  if (!r.transcribed_at) return 'pending'
  return 'review'
}

export const STATUS_LABEL: Record<ConfStatus, string> = {
  pending: 'ממתין לתמלול', error: 'תקלה בתמלול', review: 'לבדיקה', approved: 'אושר',
}

/** האם יש הקלטה שאפשר לשמוע (עותק אצלנו או מזהה קובץ בטכנוליין). */
export const hasAudio = (r: ConfRegistration, k: ConfKind) => !!(r[`${k}_storage`] || r[`${k}_file_id`])

/** ניקוי תמלול לערך סופי: בלי נקודה/פסיק בסוף, רווח יחיד. התמלול הגולמי נשמר בנפרד כפי שהוא. */
export function cleanTranscript(t: string | null | undefined): string {
  return String(t ?? '').replace(/\s+/g, ' ').trim().replace(/^[\s.,!?…-]+|[\s.,!?…-]+$/g, '').trim()
}

/** הקלטה נשמרת כנתיב; קישור להשמעה רק אם זה כתובת http(s). */
export const playableUrl = (v: string) => (/^https?:\/\//i.test(v) ? v : null)

/** תא לאקסל: תא שמתחיל בתו נוסחה מנוטרל (הזרקת נוסחאות). */
export function sheetCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

export function matchesSearch(r: ConfRegistration, q: string): boolean {
  const s = q.trim().toLowerCase()
  if (!s) return true
  return [r.phone, r.name_text, r.city_text, r.name_transcript ?? '', r.city_transcript ?? '']
    .some((x) => x.toLowerCase().includes(s))
}

// ── כפולים חשודים (16.12) ──
// 🔴 הנייד ייחודי בטבלה, ולכן כפילות היא תמיד אותו אדם עם נייד אחר: נרשם פעמיים (טלפון ואתר,
// או שני ניידים), או שהתקשר מנייד אחד ורשם נייד אחר שכבר רשום. זה רק סימון לבדיקה: לא מוחקים
// ולא ממזגים אוטומטית, כי "משה סופר" מביתר ו"משה סופר" מבית שמש יכולים להיות שני אנשים.
// השמות מתומללים, ולכן ההשוואה סלחנית: סדר המילים לא משנה, אותיות סופיות, ו/י, פיסוק,
// תוארים ("הרב", "ר'"), ואות אחת שונה במילה של 4 אותיות ומעלה ("פלדמן"/"פרידמן").

const FINALS: Record<string, string> = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' }
const TITLES = new Set(['הרב', 'רב', 'ר', 'רבי', 'מוהר', 'מוהרר', 'שליטא', 'הי', 'הגאון', 'ראש'])

/** מילות השם המשמעותיות, בצורה אחידה להשוואה. */
export function nameTokens(name: string): string[] {
  return String(name ?? '')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    .replace(/[^\u05D0-\u05EAa-zA-Z]+/g, ' ')
    .split(' ')
    .filter((w) => w && !TITLES.has(w))
    .map((w) => (w[0] + w.slice(1).replace(/[וי]/g, '')).toLowerCase())
    .filter((w) => w.length > 1)
}

function within1(a: string, b: string): boolean {
  if (a === b) return true
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false
  let i = 0, j = 0, diff = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue }
    if (++diff > 1) return false
    if (a.length > b.length) i++
    else if (b.length > a.length) j++
    else { i++; j++ }
  }
  return diff + (a.length - i) + (b.length - j) <= 1
}

/** אותו אדם לפי השם: כל מילות השם הקצר (לפחות 2) נמצאות בשם הארוך, כל מילה פעם אחת. */
export function sameName(a: string, b: string): boolean {
  let s = nameTokens(a), l = nameTokens(b)
  if (s.length > l.length) [s, l] = [l, s]
  if (s.length < 2) return false
  const left = [...l]
  for (const w of s) {
    const k = left.findIndex((x) => within1(w, x))
    if (k < 0) return false
    left.splice(k, 1)
  }
  return true
}

export type DupReason = 'name' | 'caller'
export const DUP_REASON_LABEL: Record<DupReason, string> = {
  name: 'שם דומה',
  caller: 'התקשר מנייד של נרשם אחר',
}

export type DupInfo = { group: number; reasons: DupReason[]; others: string[] }

/** קבוצות של כפולים חשודים: id → מספר קבוצה, הסיבות והשורות האחרות בקבוצה. */
export function findDuplicates(
  rows: readonly Pick<ConfRegistration, 'id' | 'phone' | 'caller_phone' | 'name_text' | 'created_at'>[],
): Map<string, DupInfo> {
  const parent = new Map(rows.map((r) => [r.id, r.id]))
  const find = (x: string): string => { while (parent.get(x) !== x) x = parent.get(x)!; return x }
  const reasons = new Map<string, Set<DupReason>>()
  const link = (a: string, b: string, why: DupReason) => {
    parent.set(find(a), find(b))
    for (const id of [a, b]) reasons.set(id, (reasons.get(id) ?? new Set()).add(why))
  }

  const byPhone = new Map(rows.map((r) => [r.phone, r]))
  for (const r of rows) {
    const other = r.caller_phone && r.caller_phone !== r.phone ? byPhone.get(r.caller_phone) : undefined
    if (other) link(r.id, other.id, 'caller')
  }
  const named = rows.filter((r) => nameTokens(r.name_text).length >= 2)
  for (let i = 0; i < named.length; i++) {
    for (let j = i + 1; j < named.length; j++) {
      if (sameName(named[i].name_text, named[j].name_text)) link(named[i].id, named[j].id, 'name')
    }
  }

  // מספור הקבוצות לפי ההרשמה הראשונה בכל קבוצה
  const members = new Map<string, string[]>()
  for (const id of reasons.keys()) members.set(find(id), [...(members.get(find(id)) ?? []), id])
  const created = new Map(rows.map((r) => [r.id, r.created_at]))
  const groups = [...members.values()]
    .map((ids) => ids.sort((a, b) => created.get(a)!.localeCompare(created.get(b)!)))
    .sort((a, b) => created.get(a[0])!.localeCompare(created.get(b[0])!))
  const out = new Map<string, DupInfo>()
  groups.forEach((ids, g) => {
    for (const id of ids) out.set(id, { group: g + 1, reasons: [...reasons.get(id)!], others: ids.filter((x) => x !== id) })
  })
  return out
}
