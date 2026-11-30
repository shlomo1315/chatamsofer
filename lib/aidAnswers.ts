// שאלות חובה בבקשת סיוע, ופירוט "אחר". נשמרות בתוך applicant_details, בלי עמודות חדשות.
export interface AidAnswers {
  hechal: 'yes' | 'no' | ''
  hechalAmount: string
  hechalDate: string
  hechalReason: string
  extra: 'yes' | 'no' | ''
  extraDetails: string
  // סיוע רפואי: צריכה שוטפת או טיפול
  medKind: 'ongoing' | 'treatment' | ''
  medDetails: string
  treatCost: string
  treatCovered: string
  // אלמנות ויתומים: צריכה שוטפת או מקרה מיוחד (כולל חתונת יתומים)
  widKind: 'ongoing' | 'special' | ''
  widSpecial: 'wedding' | 'other' | ''
  widSpecialText: string
  fund: 'yes' | 'no' | ''
  support: 'yes' | 'no' | ''
  supportDetails: string
  wedFund: 'yes' | 'no' | ''
  wedFundDetails: string
}

// הסוג שקובע אילו שאלות נוספות חובה: רפואי, אלמנות ויתומים, או אחר (בלי שאלון נוסף)
export type AidQuestionnaireKind = 'medical' | 'widows' | 'other'
export const WEDDING_DOC = 'הזמנה לחתונה'

export const EMPTY_ANSWERS: AidAnswers = {
  hechal: '', hechalAmount: '', hechalDate: '', hechalReason: '', extra: '', extraDetails: '',
  medKind: '', medDetails: '', treatCost: '', treatCovered: '',
  widKind: '', widSpecial: '', widSpecialText: '', fund: '', support: '', supportDetails: '', wedFund: '', wedFundDetails: '',
}

export type AnswerField = keyof AidAnswers | 'otherText'

const MSG: Record<AnswerField, string> = {
  hechal: 'יש לענות אם נעזרתם בעבר בבקשות ל"היכל החתם סופר".',
  hechalAmount: 'יש להזין את הסכום.',
  hechalDate: 'יש להזין את התאריך.',
  hechalReason: 'יש להזין את סיבת התמיכה.',
  extra: 'יש לענות אם קיבלתם סיוע נוסף דרכינו.',
  extraDetails: 'יש לפרט את הסיוע הנוסף.',
  otherText: 'יש לפרט את סוג הבקשה.',
  medKind: 'יש לבחור: צריכה שוטפת בתקופת המחלה או תשלום טיפול רפואי.',
  medDetails: 'יש לפרט ביתר הרחבה את המצוקה והעזרה הנדרשת.',
  treatCost: 'יש להזין את עלות הטיפול.',
  treatCovered: 'יש לפרט כמה מהעלות משולם על ידי קופת חולים, ביטוח, קרנות צדקה או אחר.',
  widKind: 'יש לבחור: עבור צריכה שוטפת או עזרה במקרה מיוחד.',
  widSpecial: 'יש לבחור את סוג המקרה המיוחד.',
  widSpecialText: 'יש לפרט את המקרה המיוחד.',
  fund: 'יש לענות אם הוקמה קרן עבור המשפחה.',
  support: 'יש לענות אם המשפחה נתמכת בקביעות על ידי "למחייתם" או תוכנית צדקה אחרת.',
  supportDetails: 'יש לפרט את התמיכה.',
  wedFund: 'יש לענות אם הוקמה קרן או תוכנית ערבים לחתונה.',
  wedFundDetails: 'יש לפרט את הקרן או תוכנית הערבים.',
}

const filled = (v: string) => v.trim().length > 0

export function answerErrors(
  a: AidAnswers, other?: { isOther: boolean; text: string }, kind: AidQuestionnaireKind = 'other',
): Partial<Record<AnswerField, string>> {
  const bad: Partial<Record<AnswerField, string>> = {}
  if (other?.isOther && !filled(other.text)) bad.otherText = MSG.otherText
  if (!a.hechal) bad.hechal = MSG.hechal
  if (a.hechal === 'yes') {
    const n = Number(a.hechalAmount.replace(/,/g, ''))
    if (!(n > 0)) bad.hechalAmount = MSG.hechalAmount
    if (!filled(a.hechalDate)) bad.hechalDate = MSG.hechalDate
    if (!filled(a.hechalReason)) bad.hechalReason = MSG.hechalReason
  }
  if (!a.extra) bad.extra = MSG.extra
  if (a.extra === 'yes' && !filled(a.extraDetails)) bad.extraDetails = MSG.extraDetails
  if (kind === 'medical') {
    if (!a.medKind) bad.medKind = MSG.medKind
    if (a.medKind === 'ongoing' && !filled(a.medDetails)) bad.medDetails = MSG.medDetails
    if (a.medKind === 'treatment') {
      if (!(Number(a.treatCost.replace(/,/g, '')) > 0)) bad.treatCost = MSG.treatCost
      if (!filled(a.treatCovered)) bad.treatCovered = MSG.treatCovered
    }
  }
  if (kind === 'widows') {
    if (!a.widKind) bad.widKind = MSG.widKind
    if (a.widKind === 'special') {
      if (!a.widSpecial) bad.widSpecial = MSG.widSpecial
      if (a.widSpecial === 'other' && !filled(a.widSpecialText)) bad.widSpecialText = MSG.widSpecialText
      if (a.widSpecial === 'wedding') {
        if (!a.wedFund) bad.wedFund = MSG.wedFund
        if (a.wedFund === 'yes' && !filled(a.wedFundDetails)) bad.wedFundDetails = MSG.wedFundDetails
      }
    }
    if (!a.fund) bad.fund = MSG.fund
    if (!a.support) bad.support = MSG.support
    if (a.support === 'yes' && !filled(a.supportDetails)) bad.supportDetails = MSG.supportDetails
  }
  return bad
}

const clean = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const yn = (v: unknown): 'yes' | 'no' | '' => (v === 'yes' || v === 'no' ? v : '')
const pick = <T extends string>(v: unknown, allowed: readonly T[]): T | '' => (allowed.includes(v as T) ? (v as T) : '')

// נקרא בשרת מהטופס (JSON). תשובת "לא" או בחירה אחרת מנקה את שדות הפירוט שלא שייכים לה.
export function parseAnswers(raw: string): AidAnswers {
  let o: Record<string, unknown> = {}
  try { const j = JSON.parse(raw); if (j && typeof j === 'object') o = j as Record<string, unknown> } catch { /* ריק */ }
  const hechal = yn(o.hechal)
  const extra = yn(o.extra)
  const medKind = pick(o.medKind, ['ongoing', 'treatment'] as const)
  const widKind = pick(o.widKind, ['ongoing', 'special'] as const)
  const widSpecial = widKind === 'special' ? pick(o.widSpecial, ['wedding', 'other'] as const) : ''
  const support = yn(o.support)
  const wedFund = widSpecial === 'wedding' ? yn(o.wedFund) : ''
  return {
    hechal,
    hechalAmount: hechal === 'yes' ? clean(o.hechalAmount, 20) : '',
    hechalDate: hechal === 'yes' ? clean(o.hechalDate, 40) : '',
    hechalReason: hechal === 'yes' ? clean(o.hechalReason, 500) : '',
    extra,
    extraDetails: extra === 'yes' ? clean(o.extraDetails, 1000) : '',
    medKind,
    medDetails: medKind === 'ongoing' ? clean(o.medDetails, 1500) : '',
    treatCost: medKind === 'treatment' ? clean(o.treatCost, 20) : '',
    treatCovered: medKind === 'treatment' ? clean(o.treatCovered, 1000) : '',
    widKind,
    widSpecial,
    widSpecialText: widSpecial === 'other' ? clean(o.widSpecialText, 500) : '',
    fund: yn(o.fund),
    support,
    supportDetails: support === 'yes' ? clean(o.supportDetails, 1000) : '',
    wedFund,
    wedFundDetails: wedFund === 'yes' ? clean(o.wedFundDetails, 1000) : '',
  }
}

export const cleanOtherText = (v: unknown) => clean(v, 300)

// חתונת יתומים: חובה לצרף הזמנה לחתונה
export const isWeddingRequest = (a: AidAnswers) => a.widKind === 'special' && a.widSpecial === 'wedding'

// סוג השאלון לפי סוג הבקשה (אלמנות ויתומים כולל את שני הסוגים הישנים)
export const questionnaireKind = (aidType: string): AidQuestionnaireKind =>
  aidType === 'medical' ? 'medical' : aidType === 'widow' || aidType === 'orphans' ? 'widows' : 'other'
