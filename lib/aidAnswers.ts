// שתי שאלות חובה בכל בקשת סיוע, ופירוט "אחר". נשמרות בתוך applicant_details, בלי עמודות חדשות.
export interface AidAnswers {
  hechal: 'yes' | 'no' | ''
  hechalAmount: string
  hechalDate: string
  hechalReason: string
  extra: 'yes' | 'no' | ''
  extraDetails: string
}

export const EMPTY_ANSWERS: AidAnswers = { hechal: '', hechalAmount: '', hechalDate: '', hechalReason: '', extra: '', extraDetails: '' }

export type AnswerField = keyof AidAnswers | 'otherText'

const MSG: Record<AnswerField, string> = {
  hechal: 'יש לענות אם נעזרתם בעבר בבקשות ל"היכל החתם סופר".',
  hechalAmount: 'יש להזין את הסכום.',
  hechalDate: 'יש להזין את התאריך.',
  hechalReason: 'יש להזין את סיבת התמיכה.',
  extra: 'יש לענות אם קיבלתם סיוע נוסף דרכינו.',
  extraDetails: 'יש לפרט את הסיוע הנוסף.',
  otherText: 'יש לפרט את סוג הבקשה.',
}

const filled = (v: string) => v.trim().length > 0

export function answerErrors(a: AidAnswers, other?: { isOther: boolean; text: string }): Partial<Record<AnswerField, string>> {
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
  return bad
}

const clean = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)
const yn = (v: unknown): 'yes' | 'no' | '' => (v === 'yes' || v === 'no' ? v : '')

// נקרא בשרת מהטופס (JSON). תשובת "לא" מנקה את שדות הפירוט שלה.
export function parseAnswers(raw: string): AidAnswers {
  let o: Record<string, unknown> = {}
  try { const j = JSON.parse(raw); if (j && typeof j === 'object') o = j as Record<string, unknown> } catch { /* ריק */ }
  const hechal = yn(o.hechal)
  const extra = yn(o.extra)
  return {
    hechal,
    hechalAmount: hechal === 'yes' ? clean(o.hechalAmount, 20) : '',
    hechalDate: hechal === 'yes' ? clean(o.hechalDate, 40) : '',
    hechalReason: hechal === 'yes' ? clean(o.hechalReason, 500) : '',
    extra,
    extraDetails: extra === 'yes' ? clean(o.extraDetails, 1000) : '',
  }
}

export const cleanOtherText = (v: unknown) => clean(v, 300)
