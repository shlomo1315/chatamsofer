import { aidMoney, detectCurrency, type AidCurrency } from './aidCurrency'
// מחלקת סיוע לפי העיצוב המאושר: סיבות, מסמכים נדרשים, סטטוסים לתצוגה,
// פענוח תשובת המנהל, חישובי הכנסה לנפש וניקוי פרטי המשפחה מהטופס.

export type AidReason = 'medical' | 'widow' | 'orphans' | 'econ' | 'other'

export const REASONS: [AidReason, string, string][] = [
  ['medical', 'סיוע רפואי', 'טיפול, ניתוח, תרופות'],
  ['widow', 'אלמנה', 'סיוע לאלמנה ולמשפחה'],
  ['orphans', 'יתומים', 'משפחה שהתייתמה'],
  ['econ', 'מצוקה כלכלית', 'חובות, הכנסה שלא מספיקה'],
  ['other', 'אחר', 'נפרט בהמשך'],
]

// סוגי הבקשה שהטופס הציבורי מציע. יתומים ומצוקה כלכלית נשארים ב-REASONS רק כדי שבקשות ישנות ימשיכו להיקרא באדמין.
export const PUBLIC_REASONS: [AidReason, string, string][] = [
  ['widow', 'אלמנות ויתומים', 'סיוע למשפחות אלמנים ואלמנות בעת מצוקה או שמחה'],
  ['medical', 'סיוע רפואי', 'סיוע במקרים רפואיים קשים'],
  ['other', 'אחר', ''],
]

export const REASON_LABEL: Record<string, string> = Object.fromEntries(REASONS.map(([k, l]) => [k, l]))

export const ID_CARD_DOC = 'צילום תעודת זהות עם ספח'
// 🔴 15.12.2026 (שלמה): נשואים — חובה של הבעל ושל האישה.
// כל מצב אחר (אלמן/גרוש = הגבר, אלמנה/גרושה = האישה) — של המבקש/ת בלבד.
export const ID_CARD_HUSBAND_DOC = 'צילום תעודת זהות עם ספח - הבעל'
export const ID_CARD_WIFE_DOC = 'צילום תעודת זהות עם ספח - האישה'
// 🔴 16.12.2026 (שלמה): הת"ז והספח בשני קבצים נפרדים (ברירת המחדל),
// ובמתג "בקובץ אחד" — שדה אחד לכל אדם, כמו קודם.
export const ID_ONLY_DOC = 'צילום תעודת זהות'
export const SEFACH_DOC = 'צילום ספח'
type IdPerson = '' | 'הבעל' | 'האישה'
const ofPerson = (base: string, p: IdPerson) => (p ? `${base} - ${p}` : base)
const combinedIdLabel = (p: IdPerson) => ofPerson(ID_CARD_DOC, p)
const splitIdLabels = (p: IdPerson) => [ofPerson(ID_ONLY_DOC, p), ofPerson(SEFACH_DOC, p)]
export const ID_CARD_LABELS = (['', 'הבעל', 'האישה'] as IdPerson[]).flatMap(p => [combinedIdLabel(p), ...splitIdLabels(p)])
export const isIdCardLabel = (label: string) => ID_CARD_LABELS.includes(label)
const marriedStatus = (m: string | null | undefined) => /^נשו/.test(String(m ?? '').trim())
const idPersons = (marital: string | null | undefined): IdPerson[] => (marriedStatus(marital) ? ['הבעל', 'האישה'] : [''])
/** צילומי הזהות שנדרשים לפי המצב המשפחתי: ת"ז וספח בנפרד, או בקובץ אחד (combined) */
export const idDocsFor = (marital: string | null | undefined, combined = false): string[] =>
  idPersons(marital).flatMap(p => (combined ? [combinedIdLabel(p)] : splitIdLabels(p)))
/**
 * צילומי הזהות שחסרים. לכל אדם מספיק קובץ משולב (ת"ז עם ספח), או ת"ז וגם ספח בנפרד.
 * העלה רק אחד מהשניים בנפרד ⇒ חסר השני. לא העלה כלום ⇒ "צילום תעודת זהות עם ספח".
 */
export function idDocsMissing(marital: string | null | undefined, have: Set<string>): string[] {
  return idPersons(marital).flatMap(p => {
    if (have.has(combinedIdLabel(p))) return []
    const split = splitIdLabels(p)
    return split.some(l => have.has(l)) ? split.filter(l => !have.has(l)) : [combinedIdLabel(p)]
  })
}
/** רשימת המסמכים של הסיבה, עם צילומי הזהות לפי המצב המשפחתי */
export const docsForRequest = (reason: AidReason, marital: string | null | undefined, combinedId = false): string[] =>
  NEED[reason].flatMap(d => (d === ID_CARD_DOC ? idDocsFor(marital, combinedId) : [d]))

export const RABBI_RECOMMENDATION_DOC = 'המלצה מרב המכיר את המשפחה ואת המקרה (לא חובה)'

export const TREATMENT_INVOICE_DOC = 'הצעת מחיר או חשבונית לטיפול (לא חובה)'

// 🔴 16.12.2026 (שלמה): בבקשת "אחר" — חובה דפי בנק של 3 החודשים האחרונים, ומסמך שמעיד על המקרה ועל העלות החריגה
export const BANK_STATEMENTS_DOC = 'דפי חשבון בנק של 3 החודשים האחרונים'
export const CASE_PROOF_DOC = 'מסמך המעיד על נכונות המקרה ועל העלות החריגה שלו'

export const NEED: Record<AidReason, string[]> = {
  medical: [ID_CARD_DOC, 'סיכום רפואי או מכתב רופא', TREATMENT_INVOICE_DOC, RABBI_RECOMMENDATION_DOC],
  widow: [ID_CARD_DOC, 'תעודת פטירה', 'אישור קצבת שארים (לא חובה)'],
  orphans: [ID_CARD_DOC, 'תעודת פטירה', 'אישור קצבת שארים (לא חובה)'],
  econ: [ID_CARD_DOC, 'תלושי שכר או אישור הכנסה', 'דפי בנק של 3 חודשים', 'מכתב רב או ממליץ (לא חובה)'],
  other: [ID_CARD_DOC, BANK_STATEMENTS_DOC, CASE_PROOF_DOC],
}

// בקשות "אחר" שהוגשו לפני 16.12.2026 נדרשו רק במסמך הזה, ולא מסומנות כחסרות בדפי בנק ובמסמך המקרה
export const LEGACY_OTHER_DOC = 'מסמך שמסביר את הצורך'
export const OTHER_DOCS_FROM = '2026-12-16T15:00:00Z'

/** מסמך שאפשר להעלות בכמה קבצים (דפי בנק: קובץ לכל חודש) */
export const MULTI_FILE_DOCS = [BANK_STATEMENTS_DOC]
export const MULTI_FILE_MAX = 3

export const isOptionalDoc = (label: string) => label.includes('(לא חובה)')

/**
 * מסמכי החובה שחסרים בבקשה, לפי הסוג והמצב המשפחתי. בקשה בלי אף מסמך מתויג (ישנה) ⇒ אין רשימה.
 * בקשה ישנה עם צילום ת"ז אחד (לפני 15.12.2026) אינה מסומנת כחסרה בצילום הבעל/האישה.
 */
export function missingDocsOf(r: {
  aid_type?: string | null
  created_at?: string | null
  applicant_details?: Record<string, unknown> | null
  beneficiary?: { marital_status?: string | null } | null
  documents?: { label?: string | null }[] | null
}): string[] {
  const have = new Set((r.documents ?? []).map(d => d.label).filter((l): l is string => !!l))
  if (!have.size || !r.aid_type || !(r.aid_type in NEED)) return []
  const marital = r.beneficiary?.marital_status || String(r.applicant_details?.marital_status ?? '')
  const legacyOther = r.aid_type === 'other'
    && (have.has(LEGACY_OTHER_DOC) || (!!r.created_at && Date.parse(r.created_at) < Date.parse(OTHER_DOCS_FROM)))
  const rest = legacyOther ? [LEGACY_OTHER_DOC] : NEED[r.aid_type as AidReason].filter(l => l !== ID_CARD_DOC)
  return [
    ...(have.has(ID_CARD_DOC) ? [] : idDocsMissing(marital, have)),
    ...rest.filter(l => !isOptionalDoc(l) && !have.has(l)),
  ]
}

// סטטוס לתצוגה: "אצל המנהל" מתפצל ל"חזר מהמנהל" כשהגיעה תשובה במייל.
export type DisplayStatus = 'pending' | 'deep' | 'inquiry' | 'manager' | 'back' | 'approved' | 'rejected'
export const ST_ORDER: DisplayStatus[] = ['pending', 'deep', 'inquiry', 'manager', 'back', 'approved', 'rejected']
export const ST: Record<DisplayStatus, string> = {
  pending: 'ממתין לטיפול', deep: 'בדיקה מעמיקה', inquiry: 'בבירור', manager: 'אצל המנהל',
  back: 'חזר מהמנהל', approved: 'מאושר', rejected: 'לא מאושר',
}
export const STH: Record<DisplayStatus, string> = {
  pending: 'בקשות חדשות', deep: 'אלמנות ויתומים, או הועבר ידנית', inquiry: 'חסר מסמך או פרט', manager: 'נשלח במייל או חזר עם תשובה',
  back: 'יש תשובה, צריך לעדכן', approved: 'החודש', rejected: 'החודש',
}

export function displayStatus(r: { status: string; decision_reply?: string | null }): DisplayStatus {
  if (r.status === 'awaiting_decision') return r.decision_reply ? 'back' : 'manager'
  if (r.status === 'approved' || r.status === 'rejected' || r.status === 'inquiry') return r.status
  if (r.status === 'deep_review') return 'deep'
  return 'pending'
}

// זיהוי בלבד: ההחלטה נשמרת רק כשהמזכירות לוחצת.
export function parseManagerReply(text: string | null | undefined): { decision: 'approved' | 'rejected' | null; amount: number | null; currency: AidCurrency } {
  const body = String(text ?? '').split(/\n\s*(?:On .+wrote:|ב-.+כתב:|-----|>)/)[0].trim()
  // 🔴 13.12.2026: "מאושר 1000$" ⇒ דולרים. בלי ציון מטבע ⇒ שקלים
  const currency: AidCurrency = detectCurrency(body) ?? 'ILS'
  if (!body) return { decision: null, amount: null, currency }
  if (/לא\s*מאושר|לא\s*לאשר|נדח|^\s*x\b/i.test(body)) return { decision: 'rejected', amount: null, currency }
  const m = body.replace(/(\d),(\d{3})/g, '$1$2').match(/\d+(?:\.\d+)?/)
  const amount = m ? Math.round(Number(m[0])) : null
  if (/מאושר|אושר|לאשר/.test(body)) return { decision: 'approved', amount: amount && amount > 0 ? amount : null, currency }
  return { decision: null, amount: null, currency }
}

export type KidStatus = 'בבית' | 'נשוי' | 'בישיבה / סמינר'
export const KID_STATUSES: KidStatus[] = ['בבית', 'נשוי', 'בישיבה / סמינר']

export interface FamilyKid { name: string; id: string; birth: string; status: KidStatus }
// counts: מספר הילדים שהמבקש הזין (סה"כ, בבית, נשואים), גם כשלא פירט שמות
export interface Family { wife?: { name: string; id: string; birth: string; phone: string } | null; kids: FamilyKid[]; counts?: { total: number; home: number; married: number } }
export interface Income { husbandJob: string; husband: number; wifeJob: string; wife: number; benefits: number; other: number; rent: number; debts: number }

const str = (v: unknown, max = 80) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max)
const date = (v: unknown) => { const s = str(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '' }
const money = (v: unknown) => { const n = Math.round(Number(String(v ?? '').replace(/[^\d.-]/g, ''))); return Number.isFinite(n) && n > 0 ? Math.min(n, 10_000_000) : 0 }

export function sanitizeFamily(raw: unknown): Family {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const w = (o.wife && typeof o.wife === 'object' ? o.wife : null) as Record<string, unknown> | null
  const wife = w && str(w.name) ? { name: str(w.name), id: str(w.id, 9).replace(/\D/g, ''), birth: date(w.birth), phone: str(w.phone, 15) } : null
  const kids = (Array.isArray(o.kids) ? o.kids : []).slice(0, 30)
    .map(k => (k && typeof k === 'object' ? k : {}) as Record<string, unknown>)
    .filter(k => str(k.name))
    .map(k => ({ name: str(k.name), id: str(k.id, 9).replace(/\D/g, ''), birth: date(k.birth), status: (KID_STATUSES.includes(k.status as KidStatus) ? k.status : 'בבית') as KidStatus }))
  const c = (o.counts && typeof o.counts === 'object' ? o.counts : null) as Record<string, unknown> | null
  const n = (v: unknown) => Math.min(40, Math.max(0, Math.trunc(Number(v) || 0)))
  const counts = c && n(c.total) > 0 ? { total: n(c.total), home: n(c.home), married: n(c.married) } : null
  return counts ? { wife, kids, counts } : { wife, kids }
}

export function sanitizeIncome(raw: unknown): Income {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return {
    husbandJob: str(o.husbandJob), husband: money(o.husband), wifeJob: str(o.wifeJob), wife: money(o.wife),
    benefits: money(o.benefits), other: money(o.other), rent: money(o.rent), debts: money(o.debts),
  }
}

export const asFamily = (v: unknown): Family | null => (v && typeof v === 'object' ? sanitizeFamily(v) : null)
export const asIncome = (v: unknown): Income | null => (v && typeof v === 'object' ? sanitizeIncome(v) : null)

export const totalIncome = (i: Income) => i.husband + i.wife + i.benefits + i.other
// נפשות: המבקש, האישה, והילדים שלא נשואים
export const souls = (f: Family | null) => 1 + (f?.wife ? 1 : 0) + (f?.kids ?? []).filter(k => k.status !== 'נשוי').length
export const perCapita = (i: Income, f: Family | null) => Math.round(totalIncome(i) / souls(f))

export function ageFrom(birth: string | null | undefined, now = new Date()): number | null {
  if (!birth || !/^\d{4}-\d{2}-\d{2}/.test(birth)) return null
  const [y, m, d] = birth.slice(0, 10).split('-').map(Number)
  let a = now.getFullYear() - y
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) a--
  return a >= 0 && a < 130 ? a : null
}

export const fmtMoney = (n: number | null | undefined) => `${Math.round(Number(n ?? 0)).toLocaleString('en-US')} ₪`

const TZ = 'Asia/Jerusalem'
const parts = (iso: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso)).map(x => [x.type, x.value]))
  for (const k of ["day", "month"]) p[k] = String(Number(p[k]))
  return p as Record<string, string>
}
export const fmtDate = (iso?: string | null) => { if (!iso) return ''; const p = parts(iso); return `${p.day}.${p.month}.${p.year}` }
export const fmtShort = (iso?: string | null) => { if (!iso) return ''; const p = parts(iso); return `${p.day}.${p.month}` }
export const fmtDateTime = (iso?: string | null) => { if (!iso) return ''; const p = parts(iso); return `${p.day}.${p.month} · ${p.hour === '24' ? '00' : p.hour}:${p.minute}` }

// נכד החת"ס: לפי התשובה בטופס ("האם אתם נכדי החתם סופר?", או כניסה לאזור האישי), או כפי שהמזכירות סימנה.
// בקשות ישנות בלי תשובה: לפי הקישור לכרטיס צאצא.
// 🔴 רק נכד צריך משפחה מאושרת במערכת לפני שליחה למנהל ולפני אישור. מי שאינו נכד לא נבדק מול האיגוד.
export const isGrandchild = (r: { claimed_descendant?: boolean | null; beneficiary_id?: string | null }) =>
  typeof r.claimed_descendant === 'boolean' ? r.claimed_descendant : !!r.beneficiary_id
export const grandchildLabel = (r: { claimed_descendant?: boolean | null; beneficiary_id?: string | null }) =>
  isGrandchild(r) ? 'נכד החת"ס' : 'לא נכד החת"ס'
/** משפחה שצריך לאשר באיגוד לפני שליחה למנהל או אישור: נכד עם כרטיס שאינו מאושר */
export const needsFamilyApproval = (
  r: { claimed_descendant?: boolean | null; beneficiary_id?: string | null },
  ben: { eligibility_status?: string | null } | null | undefined,
) => !!r.beneficiary_id && !!ben && isGrandchild(r) && ben.eligibility_status !== 'approved'

export const sourceLabel = (r: { source?: string | null; beneficiary_id?: string | null; claimed_descendant?: boolean | null }) =>
  r.source === 'admin' ? 'הוזנה במשרד' : grandchildLabel(r)

export interface PrevLike { id: string; request_no?: number | null; created_at: string; status: string; amount?: number | null; amount_currency?: string | null; aid_type?: string | null; beneficiary_id?: string | null; applicant_id_number?: string | null; beneficiary?: { id_number?: string | null } | null }

const idOf = (r: PrevLike) => String(r.applicant_id_number || r.beneficiary?.id_number || '').replace(/\D/g, '').replace(/^0+/, '')

// הבקשה הקודמת האחרונה של אותו אדם (לפי ת"ז או צאצא). פנימי בלבד.
export function findPrevious<T extends PrevLike>(r: T, all: T[]): T | null {
  const id = idOf(r)
  const prev = all
    .filter(x => x.id !== r.id && x.created_at < r.created_at && ((r.beneficiary_id && x.beneficiary_id === r.beneficiary_id) || (id && idOf(x) === id)))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
  return prev[0] ?? null
}

export function prevText(p: PrevLike): string {
  const no = p.request_no ? String(p.request_no) : '—'
  const res = p.status === 'approved' ? `אושר ${aidMoney(p.amount, p.amount_currency)}` : p.status === 'rejected' ? 'לא אושר' : ST[displayStatus(p)]
  return `${no} · ${fmtDate(p.created_at)} · ${res}`
}

// מיסוך לתצוגה במייל: ספרה ראשונה ושלוש אחרונות.
export const maskId = (id: string | null | undefined) => {
  const d = String(id ?? '').replace(/\D/g, '')
  return d.length < 5 ? d : `${d[0]}${'•'.repeat(d.length - 4)}${d.slice(-3)}`
}

// נתוני המייל למנהל מתוך שורת הבקשה (ופרטי הצאצא אם רשום).
export interface AidRowForMail extends PrevLike {
  reason?: string | null; referrer?: string | null; notes?: string | null; requested_amount?: number | null
  family?: unknown; income?: unknown; source?: string | null
  applicant_name?: string | null; applicant_address?: string | null; applicant_city?: string | null; applicant_birth_date?: string | null
  applicant_details?: Record<string, unknown> | null
  beneficiary?: { full_name?: string | null; family_name?: string | null; id_number?: string | null; birth_date?: string | null; address?: string | null; city?: string | null } | null
}

export function aidPersonName(r: AidRowForMail) {
  const b = r.beneficiary
  return (b ? [b.full_name, b.family_name].filter(Boolean).join(' ') : '') || r.applicant_name || ''
}

// הרב הממליץ בשורה אחת, עם הטלפון: "הרב פלוני, מו"ץ · טלפון 0501234567"
function rabbiLine(raw: unknown): string | null {
  const c = (raw && typeof raw === 'object' ? raw : null) as { rabbiName?: string; rabbiRole?: string; rabbiPhone?: string } | null
  const name = String(c?.rabbiName ?? '').trim()
  if (!name) return null
  const phone = String(c?.rabbiPhone ?? '').trim()
  return `${[name, String(c?.rabbiRole ?? '').trim()].filter(Boolean).join(', ')}${phone ? ` · טלפון ${phone}` : ''}`
}

export function managerMailData(r: AidRowForMail, prev: PrevLike | null, docNames: string[]) {
  const b = r.beneficiary
  const fam = asFamily(r.family)
  const inc = asIncome(r.income)
  const birth = b?.birth_date || r.applicant_birth_date || String(r.applicant_details?.birth_date ?? '')
  const kids = fam?.kids ?? []
  const under18 = kids.filter(k => { const a = ageFrom(k.birth); return a != null && a < 18 }).length
  const wifeAge = fam?.wife ? ageFrom(fam.wife.birth) : null
  const addr = [b?.address ?? r.applicant_address, b?.city ?? r.applicant_city].filter(Boolean).join(', ')
  const income: { label: string; value: string }[] = []
  if (inc) {
    if (inc.husband || inc.husbandJob) income.push({ label: 'הבעל', value: [inc.husbandJob, inc.husband ? fmtMoney(inc.husband) : ''].filter(Boolean).join(' · ') })
    if (inc.wife || inc.wifeJob) income.push({ label: 'האישה', value: [inc.wifeJob, inc.wife ? fmtMoney(inc.wife) : ''].filter(Boolean).join(' · ') })
    if (inc.benefits) income.push({ label: 'קצבאות', value: fmtMoney(inc.benefits) })
    if (inc.other) income.push({ label: 'הכנסה אחרת', value: fmtMoney(inc.other) })
    if (inc.rent) income.push({ label: 'שכר דירה', value: fmtMoney(inc.rent) })
    if (inc.debts) income.push({ label: 'חובות פתוחים', value: fmtMoney(inc.debts) })
  }
  return {
    requestNo: r.request_no ?? null,
    name: aidPersonName(r),
    sourceLabel: sourceLabel(r),
    grandchild: isGrandchild(r),
    // 🔴 15.12.2026 (שלמה): הגורם המאשר מקבל את מספר הזהות המלא, בלי מיסוך
    idNumber: String(b?.id_number || r.applicant_id_number || '').trim(),
    pastAid: pastAidOf(r.applicant_details),
    age: ageFrom(birth),
    requested: r.requested_amount ?? null,
    reasonLabel: REASON_LABEL[r.aid_type ?? ''] ?? 'סיוע',
    story: String(r.reason ?? '').trim(),
    referrer: rabbiLine(r.applicant_details?.contacts) || r.referrer || null,
    previous: prev ? `בקשה ${prev.request_no ?? '—'} מ-${fmtDate(prev.created_at)}${prev.aid_type ? ` (${REASON_LABEL[prev.aid_type] ?? ''})` : ''} · ${prev.status === 'approved' ? `אושרה ${aidMoney(prev.amount, prev.amount_currency)}` : prev.status === 'rejected' ? 'לא אושרה' : ST[displayStatus(prev)]}` : null,
    wife: fam?.wife ? `${fam.wife.name}${wifeAge != null ? ` · בת ${wifeAge}` : ''}` : null,
    kidsLine: kids.length ? `${kids.length} ילדים${under18 ? `, ${under18} מהם מתחת לגיל 18` : ''}` : null,
    address: addr || null,
    income,
    perCapitaLine: inc && totalIncome(inc) ? `${fmtMoney(perCapita(inc, fam))} (${souls(fam)} נפשות)` : null,
    docNames,
    secretaryNote: r.notes || null,
    bankLine: aidBankLine(r.applicant_details?.bank),
  }
}

// 🔴 15.12.2026 (שלמה): "האם נעזרתם בעבר בהיכל החתם סופר" + "סיוע נוסף דרכינו" מתשובות הטופס,
// בתצוגה אחת למייל לגורם המאשר, לחלונית הבקשה ולדף הבקשה. בקשה ישנה בלי תשובות ⇒ null.
export interface PastAid {
  /** נעזר בעבר: true/false, או null כשלא נשאל */
  helped: boolean | null
  amount: string
  date: string
  reason: string
  /** סיוע נוסף דרכינו: true/false/null */
  extra: boolean | null
  extraDetails: string
}
const yn = (v: unknown) => (v === 'yes' ? true : v === 'no' ? false : null)
const txt = (v: unknown) => String(v ?? '').trim()
export function pastAidOf(details: unknown): PastAid | null {
  const a = (details && typeof details === 'object' ? (details as { answers?: unknown }).answers : null) as Record<string, unknown> | null
  if (!a || typeof a !== 'object') return null
  const helped = yn(a.hechal)
  const extra = yn(a.extra)
  if (helped === null && extra === null) return null
  const raw = txt(a.hechalAmount)
  const n = Number(raw.replace(/[,\s₪]/g, ''))
  return {
    helped,
    amount: raw ? (n > 0 ? fmtMoney(n) : raw) : '',
    date: txt(a.hechalDate),
    reason: txt(a.hechalReason),
    extra,
    extraDetails: txt(a.extraDetails),
  }
}

// פרטי חשבון הבנק בשורה אחת: "בנק הפועלים (12), סניף 655 בני ברק, חשבון 123456"
export function aidBankLine(raw: unknown): string | null {
  const k = (raw && typeof raw === 'object' ? raw : null) as { bankCode?: string; bankName?: string; branchCode?: string; branchName?: string; account?: string } | null
  const account = String(k?.account ?? '').trim()
  if (!account) return null
  const bank = [k?.bankName ? `בנק ${String(k.bankName).replace(/^בנק\s+/, '')}` : 'בנק', k?.bankCode ? `(${k.bankCode})` : ''].filter(Boolean).join(' ')
  const branch = k?.branchCode ? `סניף ${k.branchCode}${k.branchName ? ` ${k.branchName}` : ''}` : ''
  return [bank, branch, `חשבון ${account}`].filter(Boolean).join(', ')
}

// לשונית "כללי" היא ברירת המחדל ומכילה את כל הבקשות, חוץ ממה שבבירור. שאר הלשוניות מסננות לפי סטטוס תצוגה.
// 🔴 16.12.2026 (שלמה): בקשה שנשלח לה בירור יורדת מהמסך (רק בלשונית "בבירור"), וחוזרת
// כשהמבקש משיב — עם תגית מהבהבת "חזר מבירור", כמו בהלוואות.
export type AidTab = 'general' | DisplayStatus
export const DEFAULT_AID_TAB: AidTab = 'general'
// 🔴 21.12.2026 (שלמה): תווית אחת "אצל המנהל" — כוללת גם את מה שחזר מהמנהל (מסומן בתג מהבהב)
export const AID_TABS: DisplayStatus[] = ST_ORDER.filter(k => k !== 'back')
export const inAidTab = (r: { status: string; decision_reply?: string | null }, tab: AidTab) => {
  const st = displayStatus(r)
  if (tab === 'general') return st !== 'inquiry'
  if (tab === 'manager') return st === 'manager' || st === 'back'
  return st === tab
}

/**
 * הבקשות שחזרו מבירור: בשרשור מול המבקש נשלחה הודעה מאיתנו, וההודעה האחרונה היא של המבקש.
 * msgs — הודעות ערוץ המבקש (channel='applicant'), בכל סדר.
 * התגית יורדת כשעונים לו שוב (חוזר לבירור) או כשהבקשה עוברת למנהל/להחלטה.
 */
export function inquiryReturnedIds(msgs: { request_id: string; direction: string; created_at: string }[]): Set<string> {
  const last = new Map<string, { dir: string; at: string }>()
  const asked = new Set<string>()
  for (const m of msgs) {
    if (m.direction === 'staff') asked.add(m.request_id)
    const p = last.get(m.request_id)
    if (!p || m.created_at > p.at) last.set(m.request_id, { dir: m.direction, at: m.created_at })
  }
  return new Set([...last].filter(([id, l]) => l.dir === 'applicant' && asked.has(id)).map(([id]) => id))
}
export const isInquiryReturned = (r: { status: string; inquiry_returned?: boolean }) =>
  !!r.inquiry_returned && (r.status === 'pending' || r.status === 'deep_review')

// 🔴 16.12.2026 (שלמה): חלונית צפה "תשובה חדשה מהמבקש" — בקשה שההודעה האחרונה בה מהמבקש ולא נקראה.
// נקראת = נפתחה לשונית ההתכתבות עם המבקש (is_read). count = הודעות שלא נקראו מאז ההודעה האחרונה שלנו.
export interface AidReplyMsg { id: string; request_id: string; direction: string; body: string | null; created_at: string; is_read: boolean }
export interface AidNewReply { request_id: string; msg_id: string; body: string; at: string; count: number }
export function newRepliesOf(msgs: AidReplyMsg[]): AidNewReply[] {
  const by = new Map<string, AidReplyMsg[]>()
  for (const m of msgs) { const l = by.get(m.request_id); if (l) l.push(m); else by.set(m.request_id, [m]) }
  const out: AidNewReply[] = []
  for (const [rid, list] of by) {
    list.sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    const last = list[list.length - 1]
    if (last.direction !== 'applicant' || last.is_read) continue
    // 🔴 16.12.2026 (שלמה): רק מי שחזר מבירור — שלחנו לו הודעה לפני כן. מי שכתב מעצמו לא קופץ.
    if (!list.some(m => m.direction === 'staff')) continue
    let count = 0
    for (let i = list.length - 1; i >= 0 && list[i].direction !== 'staff'; i--) if (!list[i].is_read) count++
    out.push({ request_id: rid, msg_id: last.id, body: (last.body ?? '').replace(/\s+/g, ' ').trim(), at: last.created_at, count })
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * 🔴 27.12.2026 (שמרלר): אחרי אישור המבקש מתבקש לאשר במייל חוזר שהכסף התקבל — ואיש לא ראה שהשיב.
 * תשובה אחרי אישור = הודעה מהמבקש שהגיעה אחרי מייל האישור. תשובת בירור ישנה שלא נקראה לא נחשבת.
 */
export function isAfterApproval(r: { status?: string | null; final_message_sent_at?: string | null }, at: string): boolean {
  // ⚠️ Date.parse ולא השוואת טקסט: התאריכים מגיעים בשני פורמטים (Z / ‎+00:00)
  return r.status === 'approved' && !!r.final_message_sent_at && Date.parse(at) > Date.parse(r.final_message_sent_at)
}
export type ApprovedReply = 'new' | 'seen'
/** לכל בקשה שאושרה והמבקש השיב אחרי האישור: יש תשובה שלא נקראה (new) או שהכל נקרא (seen). */
export function approvedReplies(
  reqs: { id: string; status?: string | null; final_message_sent_at?: string | null }[],
  msgs: { request_id: string; direction: string; created_at: string; is_read?: boolean | null }[],
): Map<string, ApprovedReply> {
  const by = new Map(reqs.map(r => [r.id, r]))
  const out = new Map<string, ApprovedReply>()
  for (const m of msgs) {
    const r = by.get(m.request_id)
    if (m.direction !== 'applicant' || !r || !isAfterApproval(r, m.created_at)) continue
    if (!m.is_read) out.set(r.id, 'new')
    else if (!out.has(r.id)) out.set(r.id, 'seen')
  }
  return out
}

/** המסמך שהטופס שומר מחתימת המגיש (app/api/medical/submit). */
export const AID_SIGNATURE_DOC = 'חתימת המגיש'

/**
 * 🔴 17.12.2026 (שלמה): שם השולח בכל מייל לגורם המאשר. כך הנדיב קורא לקרן הצדקה שלו.
 * (עד היום — שם המבקש.)
 */
export const AID_MANAGER_FROM_NAME = 'אגף סיוע - שירבו זכויותינו'

/**
 * 🔴 17.12.2026 (שלמה): תמונת החתימה לא נשלחת לגורם המאשר — "הנדיב לא הבין מה זה".
 * היא נשארת בבקשה במערכת. לא מצורפת ולא מופיעה ברשימת המסמכים במכתב.
 */
export function isAidSignatureDoc(d: { label?: string | null; file_name?: string | null }): boolean {
  return String(d.label ?? '').trim() === AID_SIGNATURE_DOC || String(d.file_name ?? '').trim().toLowerCase() === 'signature.png'
}
