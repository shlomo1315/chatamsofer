// ─────────────────────────────────────────────────────────────────────────────
// היסטוריית פעילות בכרטסת צאצא: כל ההטבות של המשפחה, בכל המחלקות, בשתי
// תקופות: "מאז הרישום" (נרשם במערכת) ו"מלפני המערכת" (טופס הרישום + קובץ
// הגמ"ח הישן). המודול טהור: מקבל שורות גולמיות ומחזיר פריטים מוכנים להצגה.
//
// 🔴 כללים (אושרו במוקאפ mockup-family-benefits-history, כיוון ג + ב):
//   • דולר ושקל לעולם לא מחוברים לסכום אחד. הלוואות בדולר בלבד.
//   • בסה"כ נספר רק מה שנמסר בפועל (נטען / שולם / הופקד). אושר וטרם נמסר,
//     או בבירור: מוצג באפור "בדרך, לא בסה״כ".
//   • past_benefits הוא כן/לא בלבד: "לא נרשם סכום", ולא אפס.
//   • פער בין ההצהרה בטופס לקובץ הגמ"ח: שתי שורות, ובשורת ההצהרה הערה.
//   • 🔴 מענקי שדכנים, יריד ספרים וקוויטלאך אינם הטבה של צאצא ואינם כאן.
// ─────────────────────────────────────────────────────────────────────────────
import { HDate } from '@hebcal/core'
import { fmtLoanAmount } from './loanCurrency'
import { registrationSourceLabel } from './distributionSources'
import { babiesOf } from './babyNames'
import { wasTaken, parseAmount, type LegacyLoan } from './legacyLoans'

export type Dept = 'hol' | 'mat' | 'loan' | 'aid' | 'wid' | 'other'
export type Currency = 'ILS' | 'USD'
export type Era = 'sys' | 'pre'
/** done=נמסר · wait=בדרך/בבירור · no=נדחה/בוטל · decl=הצהרה בטופס · file=קובץ הגמ"ח */
export type ItemState = 'done' | 'wait' | 'no' | 'decl' | 'file'

export const DEPT_LABEL: Record<Dept, string> = {
  hol: 'חלוקות חגים', mat: 'יולדות', loan: 'הלוואות', aid: 'מחלקת סיוע', wid: 'אלמנות', other: 'אחר',
}
export const DEPT_CURRENCY: Record<Dept, Currency> = {
  hol: 'ILS', mat: 'ILS', loan: 'USD', aid: 'ILS', wid: 'ILS', other: 'ILS',
}
export const DEPT_ORDER: Dept[] = ['hol', 'mat', 'loan', 'aid', 'wid', 'other']

/** תאריך לתצוגה: עברי + לועזי + חודש עברי לקיבוץ בציר הזמן. */
export interface DayStamp {
  /** YYYY-MM-DD לפי שעון ישראל — למיון. */
  iso: string
  /** "כ׳ כסלו תשפ״ז" */
  h: string
  /** "30.11.2026" */
  g: string
  /** "כסלו תשפ״ז" */
  ym: string
}

export interface Step { label: string; at: DayStamp | null; state: 'ok' | 'cur' | 'todo' }

export interface HistoryItem {
  id: string
  dept: Dept
  era: Era
  title: string
  sub: string
  amount: number | null
  currency: Currency
  /** נמסר בפועל ⇒ נכנס לסה"כ. */
  counted: boolean
  state: ItemState
  stateLabel: string
  /** התאריך שלפיו הפריט ממוין בציר הזמן, ומה קרה בו. */
  date: DayStamp | null
  dateLabel: string
  /** תיאור תקופה כשאין תאריך מדויק (למשל "תשרי תשפ״ו" מהטופס). */
  period?: string
  steps?: Step[]
  note?: string
  href?: string
  source: string
  rejected: boolean
}

export interface BenefitsHistoryData {
  registered: DayStamp | null
  items: HistoryItem[]
  topics: string[]
  /** האם להציג את מחלקת האלמנות (יש תיק באגף). */
  hasWidowCase: boolean
}

// ── תאריכים ──

const stripNikud = (s: string) => s.replace(/־/g, ' ').replace(/[֑-ׇ]/g, '')
const IL_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' })

/** חותמת יום מתאריך או חותמת זמן. null על ערך ריק או פגום (לא זורק בזמן render). */
export function dayStamp(v: string | null | undefined): DayStamp | null {
  if (!v || typeof v !== 'string') return null
  let iso: string
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) iso = v
  else {
    const d = new Date(v)
    if (isNaN(d.getTime())) return null
    iso = IL_DAY.format(d) // YYYY-MM-DD בשעון ישראל
  }
  const [y, m, dd] = iso.split('-').map(Number)
  const local = new Date(y, m - 1, dd, 12)
  if (isNaN(local.getTime()) || local.getMonth() !== m - 1) return null
  const h = stripNikud(new HDate(local).renderGematriya())
  const sp = h.indexOf(' ')
  return { iso, h, g: `${String(dd).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`, ym: sp > 0 ? h.slice(sp + 1) : h }
}

/** "כ׳ כסלו" — היום והחודש בלבד, לשלבים ולציר הזמן. */
export const shortHeb = (d: DayStamp) => {
  const parts = d.h.split(' ')
  return parts.length > 2 ? parts.slice(0, -1).join(' ') : d.h
}

// ── עזרים ──

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const has = (v: unknown) => typeof v === 'string' ? v.trim() !== '' : v != null
const last4 = (card: unknown) => {
  const d = String(card ?? '').replace(/\D/g, '')
  return d.length >= 4 ? `כרטיס ‎•••• ${d.slice(-4)}` : ''
}
const ils = (n: number) => `₪${Math.round(n).toLocaleString('en-US')}`
export const fmtMoney = (n: number, c: Currency) => c === 'USD' ? fmtLoanAmount(n) : ils(n)
const join = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(' · ')
/** שנה עברית כפי שנשמרה ("תשפ''ז") → גרשיים תקניים. */
const normYear = (y: unknown) => String(y ?? '').replace(/''|"/g, '״').trim()

function step(label: string, at: string | null | undefined, done?: boolean): Step {
  const d = dayStamp(at ?? null)
  return { label, at: d, state: d || done ? 'ok' : 'todo' }
}
/** הצעד הראשון שלא הושלם מסומן "נוכחי" — רק כשהתהליך עדיין פתוח. */
function markCurrent(steps: Step[], open: boolean): Step[] {
  if (!open) return steps
  const i = steps.findIndex(s => s.state === 'todo')
  if (i >= 0) steps[i] = { ...steps[i], state: 'cur' }
  return steps
}

// ── טיפוסי קלט (שורות גולמיות מהמסד) ──

export interface DistRow {
  id: string; amount?: number | string | null; source?: string | null
  approval_status?: string | null; load_status?: string | null
  registered_at?: string | null; approved_at?: string | null; card_linked_at?: string | null
  loaded_at?: string | null; received_at?: string | null; email_sent_at?: string | null
  card_number?: string | null; rejected_reason?: string | null; distribution_id?: string | null
  distribution?: { name?: string | null; year?: string | null; amount_per_family?: number | string | null } | { name?: string | null; year?: string | null; amount_per_family?: number | string | null }[] | null
  center?: { name?: string | null; city?: string | null } | { name?: string | null; city?: string | null }[] | null
}
export interface MaternityRow {
  id: string; status?: string | null; created_at?: string | null; approved_at?: string | null
  birth_date?: string | null; baby_name?: string | null; babies?: unknown; baby_gender?: string | null
  baby_id_number?: string | null; baby_id_type?: string | null; is_twins?: boolean | null
  wants_food_card?: boolean | null; wants_recovery?: boolean | null
  card_number?: string | null; card_load_status?: string | null; card_load_amount?: number | string | null
  card_loaded_at?: string | null; card_unloaded_amount?: number | string | null; card_expires_at?: string | null
  recovery_home?: string | null; recovery_nights?: number | null; recovery_stay_from?: string | null; recovery_stay_to?: string | null
  recovery_amount?: number | string | null; recovery_amount_status?: string | null; recovery_amount_at?: string | null
  rejection_reason?: string | null
}
export interface ReceiptRow { aid_id: string; amount?: number | string | null; home?: string | null }
export interface LoanRow {
  id: string; status?: string | null; amount?: number | string | null; approved_amount?: number | string | null
  installments?: number | null; monthly_payment?: number | string | null; purpose?: string | null
  created_at?: string | null; approved_at?: string | null; note_sent_at?: string | null; disbursed_at?: string | null
  rejected_at?: string | null; rejection_reason?: string | null
}
export interface AidRow {
  id: string; status?: string | null; reason?: string | null; aid_type?: string | null
  amount?: number | string | null; requested_amount?: number | string | null; amount_currency?: string | null
  created_at?: string | null; sent_to_decision_at?: string | null; decision_replied_at?: string | null
  final_message_sent_at?: string | null
}
export interface WidowPaymentRow { id: string; amount?: number | string | null; paid_at?: string | null; type?: string | null; note?: string | null }
export interface WidowRequestRow { id: string; request_type?: string | null; description?: string | null; amount?: number | string | null; status?: string | null; reviewed_at?: string | null; created_at?: string | null }
export interface PastBenefits {
  recovery_home?: boolean; food_card?: boolean; holiday_grant?: boolean; catering?: boolean
  tishrei_5786?: boolean; pesach_5786?: boolean; shavuot_5786?: boolean
  loan?: boolean; loan_amount?: string | number; other?: boolean; other_details?: string
  update_topics?: string[]
}

export interface BuildInput {
  registeredAt?: string | null
  distributions?: DistRow[]
  maternity?: MaternityRow[]
  receipts?: ReceiptRow[]
  loans?: LoanRow[]
  aid?: AidRow[]
  widowPayments?: WidowPaymentRow[]
  widowRequests?: WidowRequestRow[]
  legacyLoans?: Pick<LegacyLoan, 'id' | 'file_number' | 'fund' | 'approved_amount' | 'taken_amount' | 'installments'>[]
  pastBenefits?: PastBenefits | null
}

const one = <T,>(v: T | T[] | null | undefined): T | null => Array.isArray(v) ? (v[0] ?? null) : (v ?? null)

// ── חלוקות חגים ──

function holidayItems(rows: DistRow[]): HistoryItem[] {
  return rows.map(r => {
    const dist = one(r.distribution)
    const center = one(r.center)
    const amount = num(r.amount) ?? num(dist?.amount_per_family)
    const loaded = r.load_status === 'loaded' || has(r.loaded_at)
    const rejected = r.approval_status === 'rejected'
    const approved = r.approval_status === 'approved' || has(r.approved_at)
    const [state, stateLabel]: [ItemState, string] =
      rejected ? ['no', 'נדחה']
      : loaded ? ['done', 'נטען']
      : r.load_status === 'failed' ? ['wait', 'הטעינה נכשלה']
      : approved ? ['wait', 'אושר · טרם נטען']
      : ['wait', 'ממתין לאישור']
    const steps: Step[] = [step('נרשם', r.registered_at), step('אושר', r.approved_at, approved)]
    if (has(r.email_sent_at)) steps.push(step('שובר נשלח', r.email_sent_at))
    if (has(r.card_linked_at)) steps.push(step('כרטיס שויך', r.card_linked_at))
    steps.push(step('נטען בכרטיס', r.loaded_at, loaded))
    const name = [dist?.name?.trim() || 'חלוקה', normYear(dist?.year)].filter(Boolean).join(' ')
    const date = dayStamp(r.loaded_at) ?? dayStamp(r.approved_at) ?? dayStamp(r.registered_at)
    return {
      id: `hol-${r.id}`, dept: 'hol', era: 'sys',
      title: `${name} · כרטיס מזון`,
      sub: join(`נרשם ${registrationSourceLabel(r.source)}`, center?.name && `מוקד ${center.name}${center.city ? `, ${center.city}` : ''}`, last4(r.card_number), rejected && r.rejected_reason),
      amount, currency: 'ILS', counted: loaded && !rejected && amount != null,
      state, stateLabel, date,
      dateLabel: loaded ? 'נטען' : approved ? 'אושר' : 'נרשם',
      steps: rejected ? steps : markCurrent(steps, !loaded),
      href: r.distribution_id ? `/admin/distributions/${r.distribution_id}` : undefined,
      source: 'distribution_recipients + distributions', rejected,
    } satisfies HistoryItem
  })
}

// ── יולדות ──

function maternityItems(rows: MaternityRow[], receipts: ReceiptRow[]): HistoryItem[] {
  const out: HistoryItem[] = []
  for (const m of rows) {
    const rejected = m.status === 'cancelled' || m.status === 'rejected'
    const approved = m.status === 'active' || m.status === 'completed' || has(m.approved_at)
    const names = babiesOf(m as Parameters<typeof babiesOf>[0]).map(b => (b.name ?? '').trim()).filter(Boolean)
    const birth = dayStamp(m.birth_date)
    const birthTxt = join(names.length ? `לידת ${names.join(' ו')}` : 'לידה', birth && shortHeb(birth))
    const href = `/admin/maternity/${m.id}`
    const base = { dept: 'mat' as const, era: 'sys' as const, currency: 'ILS' as const, href, rejected }

    const cardLoaded = m.card_load_status === 'loaded' || m.card_load_status === 'unloaded' || has(m.card_loaded_at)
    const cardAmt = num(m.card_load_amount)
    const wantsCard = cardLoaded || cardAmt != null || m.wants_food_card === true || has(m.card_number)
    const recDone = m.recovery_amount_status === 'executed'
    const recAmt = num(m.recovery_amount)
    const wantsRec = recDone || recAmt != null || has(m.recovery_home) || m.wants_recovery === true

    const st = (done: boolean, doneLabel: string): [ItemState, string] =>
      rejected ? ['no', 'בוטל'] : done ? ['done', doneLabel] : approved ? ['wait', 'אושר · טרם נמסר'] : ['wait', 'ממתין לאישור']

    if (wantsCard) {
      const [state, stateLabel] = st(cardLoaded, 'נטען')
      const unloaded = num(m.card_unloaded_amount)
      const steps = [step('הוגש', m.created_at), step('אושר', m.approved_at, approved), step('נטען בכרטיס', m.card_loaded_at, cardLoaded)]
      out.push({
        ...base, id: `mat-card-${m.id}`, title: 'כרטיס מזון ליולדת',
        sub: join(birthTxt, last4(m.card_number), m.card_load_status === 'unloaded' && unloaded ? `יתרה של ${ils(unloaded)} נפרקה בתום התוקף` : null),
        amount: cardAmt, counted: cardLoaded && !rejected && cardAmt != null, state, stateLabel,
        date: dayStamp(m.card_loaded_at) ?? dayStamp(m.approved_at) ?? dayStamp(m.created_at),
        dateLabel: cardLoaded ? 'נטען' : approved ? 'אושר' : 'הוגש',
        steps: rejected ? steps : markCurrent(steps, !cardLoaded),
        source: 'maternity_aids (card_*)',
      })
    }
    if (wantsRec) {
      const [state, stateLabel] = st(recDone, 'שולם')
      const mine = receipts.filter(r => r.aid_id === m.id)
      const stay = dayStamp(m.recovery_stay_from)
      const stayTo = dayStamp(m.recovery_stay_to)
      const steps = [step('הוגש', m.created_at), step('אושר', m.approved_at, approved), step('שולם לבית ההחלמה', m.recovery_amount_at, recDone)]
      out.push({
        ...base, id: `mat-rec-${m.id}`,
        title: `בית החלמה${m.recovery_nights ? ` · ${m.recovery_nights} לילות` : ''}`,
        sub: join(birthTxt, m.recovery_home, stay && `שהייה ${shortHeb(stay)}${stayTo ? `–${shortHeb(stayTo)}` : ''}`, mine.length ? `${mine.length} קבלות` : null),
        amount: recAmt, counted: recDone && !rejected && recAmt != null, state, stateLabel,
        date: dayStamp(m.recovery_amount_at) ?? dayStamp(m.approved_at) ?? dayStamp(m.created_at),
        dateLabel: recDone ? 'שולם' : approved ? 'אושר' : 'הוגש',
        steps: rejected ? steps : markCurrent(steps, !recDone),
        source: 'maternity_aids (recovery_*) + recovery_receipts',
      })
    }
    if (!wantsCard && !wantsRec) {
      const [state, stateLabel]: [ItemState, string] = rejected ? ['no', 'בוטל'] : approved ? ['wait', 'אושר'] : ['wait', 'ממתין לאישור']
      out.push({
        ...base, id: `mat-${m.id}`, title: 'תיק לידה', sub: birthTxt,
        amount: null, counted: false, state, stateLabel,
        date: dayStamp(m.approved_at) ?? dayStamp(m.created_at), dateLabel: approved ? 'אושר' : 'הוגש',
        steps: [step('הוגש', m.created_at), step('אושר', m.approved_at, approved)],
        source: 'maternity_aids',
      })
    }
  }
  return out
}

// ── הלוואות (דולר) ──

const LOAN_DELIVERED = ['active', 'completed', 'defaulted']
const LOAN_LABEL: Record<string, string> = {
  pending: 'ממתינה', inquiry: 'בבירור', approved: 'אושרה · טרם הופקדה',
  active: 'פעילה · הופקדה', completed: 'הושלמה', defaulted: 'בפיגור', rejected: 'נדחתה', cancelled: 'בוטלה',
}

function loanItems(rows: LoanRow[]): HistoryItem[] {
  return rows.filter(l => l.status !== 'awaiting_rabbi_form').map(l => {
    const status = l.status ?? ''
    const rejected = status === 'rejected' || status === 'cancelled'
    const delivered = !rejected && (has(l.disbursed_at) || LOAN_DELIVERED.includes(status))
    const approved = delivered || status === 'approved' || has(l.approved_at)
    const requested = num(l.amount)
    const amount = num(l.approved_amount) ?? requested
    const state: ItemState = rejected ? 'no' : delivered ? 'done' : 'wait'
    const steps = [step('הוגש', l.created_at), step('אושר', l.approved_at, approved)]
    if (has(l.note_sent_at)) steps.push(step('שטר נשלח', l.note_sent_at))
    steps.push(step('הופקד', l.disbursed_at, delivered))
    return {
      id: `loan-${l.id}`, dept: 'loan', era: 'sys',
      title: `הלוואה${l.purpose?.trim() ? ` · ${l.purpose.trim()}` : ''}`,
      sub: join(
        requested != null && `ביקשו ${fmtLoanAmount(requested)}`,
        l.installments ? `${l.installments} תשלומים${num(l.monthly_payment) ? ` של ${fmtLoanAmount(num(l.monthly_payment))}` : ''}` : null,
        rejected && l.rejection_reason?.trim(),
      ),
      amount, currency: 'USD', counted: delivered && amount != null,
      state, stateLabel: LOAN_LABEL[status] ?? status,
      date: dayStamp(l.disbursed_at) ?? (rejected ? dayStamp(l.rejected_at) : null) ?? dayStamp(l.approved_at) ?? dayStamp(l.created_at),
      dateLabel: has(l.disbursed_at) ? 'הופקד' : rejected ? 'נדחה' : has(l.approved_at) ? 'אושר' : 'הוגש',
      steps: rejected ? steps : markCurrent(steps, !delivered),
      href: `/admin/loans/${l.id}`, source: 'loans', rejected,
    } satisfies HistoryItem
  })
}

// ── מחלקת סיוע ──

const AID_LABEL: Record<string, string> = {
  pending: 'ממתינה', awaiting_decision: 'נשלח להכרעה', deep_review: 'בבירור', approved: 'אושר', rejected: 'נדחה',
}

function aidItems(rows: AidRow[]): HistoryItem[] {
  return rows.map(a => {
    const status = a.status ?? ''
    const rejected = status === 'rejected'
    const approved = status === 'approved'
    const currency: Currency = a.amount_currency === 'USD' ? 'USD' : 'ILS'
    const amount = num(a.amount)
    const requested = num(a.requested_amount)
    const reason = (a.reason ?? '').replace(/\s+/g, ' ').trim()
    const steps = [step('הוגש', a.created_at), step('נשלח להכרעה', a.sent_to_decision_at)]
    steps.push(step(rejected ? 'נדחה' : 'אושר', a.decision_replied_at ?? a.final_message_sent_at, approved || rejected))
    return {
      id: `aid-${a.id}`, dept: 'aid', era: 'sys',
      title: `סיוע${reason ? ` · ${reason.length > 60 ? reason.slice(0, 60) + '…' : reason}` : ''}`,
      sub: join(a.aid_type, requested != null && `ביקשו ${fmtMoney(requested, currency)}`),
      amount, currency,
      // 🔴 בסיוע אין שלב תשלום במערכת: הבקשה נגמרת במייל האישור.
      counted: approved && amount != null,
      state: rejected ? 'no' : approved ? 'done' : 'wait', stateLabel: AID_LABEL[status] ?? status,
      date: dayStamp(a.decision_replied_at) ?? dayStamp(a.sent_to_decision_at) ?? dayStamp(a.created_at),
      dateLabel: approved ? 'אושר' : rejected ? 'נדחה' : has(a.sent_to_decision_at) ? 'נשלח להכרעה' : 'הוגש',
      steps: rejected || approved ? steps : markCurrent(steps, true),
      href: `/admin/financial-aid/${a.id}`, source: 'financial_aid_requests', rejected,
    } satisfies HistoryItem
  })
}

// ── אלמנות ──

function widowItems(pays: WidowPaymentRow[], reqs: WidowRequestRow[]): HistoryItem[] {
  const out: HistoryItem[] = pays.map(p => ({
    id: `widp-${p.id}`, dept: 'wid', era: 'sys',
    title: `תשלום לאלמנה${p.type ? ` · ${p.type}` : ''}`, sub: p.note?.trim() ?? '',
    amount: num(p.amount), currency: 'ILS', counted: num(p.amount) != null,
    state: 'done', stateLabel: 'שולם', date: dayStamp(p.paid_at), dateLabel: 'שולם',
    steps: [step('שולם', p.paid_at, true)], source: 'widow_support_payments', rejected: false,
  }))
  for (const r of reqs) {
    const rejected = r.status === 'rejected'
    out.push({
      id: `widr-${r.id}`, dept: 'wid', era: 'sys',
      title: `בקשה${r.request_type ? ` · ${r.request_type}` : ''}`,
      // התשלום עצמו נרשם בנפרד ב-widow_support_payments — הבקשה לא נספרת, אחרת יוכפל.
      sub: join(r.description?.trim(), 'התשלום עצמו מופיע בנפרד'),
      amount: num(r.amount), currency: 'ILS', counted: false,
      state: rejected ? 'no' : r.status === 'approved' ? 'done' : 'wait',
      stateLabel: rejected ? 'נדחתה' : r.status === 'approved' ? 'אושרה' : 'ממתינה',
      date: dayStamp(r.reviewed_at) ?? dayStamp(r.created_at), dateLabel: has(r.reviewed_at) ? 'נבדקה' : 'הוגשה',
      steps: [step('הוגשה', r.created_at), step(rejected ? 'נדחתה' : 'נבדקה', r.reviewed_at)],
      source: 'widow_requests', rejected,
    })
  }
  return out
}

// ── מלפני המערכת ──

function preItems(pb: PastBenefits | null | undefined, legacy: NonNullable<BuildInput['legacyLoans']>): HistoryItem[] {
  const out: HistoryItem[] = []
  const decl = (id: string, dept: Dept, title: string, period?: string, sub = 'מטופס הרישום'): HistoryItem => ({
    id: `pre-${id}`, dept, era: 'pre', title, sub, amount: null, currency: DEPT_CURRENCY[dept], counted: false,
    state: 'decl', stateLabel: 'הצהרה', date: null, dateLabel: '', period,
    source: `beneficiaries.past_benefits.${id}`, rejected: false,
  })

  // קובץ הגמ"ח הישן — יש סכום, אין תאריך.
  for (const l of legacy) {
    const taken = wasTaken(l)
    const appr = num(l.approved_amount)
    const tk = num(l.taken_amount)
    out.push({
      id: `legacy-${l.id}`, dept: 'loan', era: 'pre',
      title: `הלוואה מקובץ הגמ״ח${l.file_number ? ` · תיק ${l.file_number}` : ''}`,
      sub: join(l.fund && `קרן ${l.fund}`, appr != null && `אושר ${fmtLoanAmount(appr)}`, taken ? `נלקח ${fmtLoanAmount(tk ?? 0)}` : 'לא נלקח', l.installments ? `${l.installments} תשלומים` : null),
      amount: taken ? tk : appr, currency: 'USD', counted: taken && tk != null,
      state: 'file', stateLabel: taken ? 'קובץ הגמ״ח' : 'אושר, לא נלקח',
      date: null, dateLabel: '', source: 'legacy_loans (לפי ת״ז)', rejected: false,
    })
  }
  if (!pb) return out

  if (pb.loan) {
    const declared = parseAmount(pb.loan_amount)
    const fileTaken = legacy.filter(wasTaken).reduce((s, l) => s + (num(l.taken_amount) ?? 0), 0)
    let note: string | undefined
    if (!legacy.length) note = 'לא נמצאה הלוואה בקובץ הגמ״ח לפי ת״ז'
    else if (declared != null && Math.round(declared) !== Math.round(fileTaken)) {
      note = `בטופס נכתב ${fmtLoanAmount(declared)}, ובקובץ הגמ״ח רשום ${fmtLoanAmount(fileTaken)}`
    }
    out.push({ ...decl('loan_amount', 'loan', 'הוצהר בטופס הרישום: הלוואה'), amount: declared, note })
  }
  if (pb.holiday_grant) {
    const marked = ([['tishrei_5786', 'תשרי תשפ״ו'], ['pesach_5786', 'פסח תשפ״ו'], ['shavuot_5786', 'שבועות תשפ״ו']] as const)
      .filter(([k]) => pb[k])
    if (marked.length) for (const [k, label] of marked) out.push(decl(k, 'hol', `מענק לקראת החגים · ${label}`, label))
    else out.push(decl('holiday_grant', 'hol', 'מענק לקראת החגים'))
  }
  if (pb.food_card) out.push(decl('food_card', 'mat', 'כרטיס מזון ליולדות'))
  if (pb.recovery_home) out.push(decl('recovery_home', 'mat', 'בית החלמה ליולדות'))
  if (pb.catering) out.push(decl('catering', 'mat', 'קייטרינג מוזל "ויגילו בשמחה"'))
  if (pb.other) out.push(decl('other', 'other', 'עזרה אחרת', undefined, pb.other_details?.trim() || 'מטופס הרישום'))
  return out
}

/** בניית כל ההיסטוריה. הפריטים במערכת ממוינים מהחדש לישן. */
export function buildBenefitsHistory(input: BuildInput): BenefitsHistoryData {
  const sys = [
    ...holidayItems(input.distributions ?? []),
    ...maternityItems(input.maternity ?? [], input.receipts ?? []),
    ...loanItems(input.loans ?? []),
    ...aidItems(input.aid ?? []),
    ...widowItems(input.widowPayments ?? [], input.widowRequests ?? []),
  ].sort((a, b) => (b.date?.iso ?? '').localeCompare(a.date?.iso ?? ''))
  const pre = preItems(input.pastBenefits, input.legacyLoans ?? [])
  const topics = Array.isArray(input.pastBenefits?.update_topics) ? input.pastBenefits!.update_topics!.filter(Boolean) : []
  return {
    registered: dayStamp(input.registeredAt ?? null),
    items: [...sys, ...pre],
    topics,
    hasWidowCase: (input.widowPayments?.length ?? 0) + (input.widowRequests?.length ?? 0) > 0,
  }
}

/** סכום שנמסר לפי מטבע. 🔴 לעולם לא מחבר דולר ושקל. */
export function deliveredTotals(items: HistoryItem[]): Record<Currency, number> {
  const t: Record<Currency, number> = { ILS: 0, USD: 0 }
  for (const i of items) if (i.counted && !i.rejected && i.amount != null) t[i.currency] += i.amount
  return t
}
/** סכום "בדרך": אושר/בבירור וטרם נמסר, במערכת בלבד. */
export function onTheWayTotals(items: HistoryItem[]): Record<Currency, number> {
  const t: Record<Currency, number> = { ILS: 0, USD: 0 }
  for (const i of items) if (i.era === 'sys' && !i.counted && !i.rejected && i.amount != null) t[i.currency] += i.amount
  return t
}
