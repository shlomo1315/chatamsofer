// רישום לכנס השדכנים בטלפון — לוגיקה טהורה (בלי מסד). כל פנייה היא צעד אחד:
// השאלה הבאה היא הראשונה שעוד אין לה תשובה ב-REQUEST המצטבר (שם המודול = q<seq>).
import { askDigits, goodbye, say } from '../modules'
import type { TlParams, TlResult } from '../types'

export type ConferenceQuestion = {
  id: string; seq: number; text: string; kind: 'record' | 'digits'; max_digits: number; min_digits: number
}

export const INTRO = 'ברוכים הבאים לרישום לכנס השדכנים.'
export const THANKS = 'תודה, הפרטים נקלטו. נתראה בכנס. שלום'
export const CLOSED = 'הרישום לכנס אינו פתוח כעת. תודה ושלום'
/** תשובה ארוכה מזה נחתכת לפני שמירה (הגנה על המסד). */
export const MAX_ANSWER = 500

export const varOf = (q: Pick<ConferenceQuestion, 'seq'>) => `q${q.seq}`

/** התשובה לשאלה, או undefined אם עוד לא נענתה. דילוג (#) נשמר כתשובה ריקה. */
export function answerOf(params: TlParams, q: ConferenceQuestion): string | undefined {
  const v = varOf(q)
  const raw = q.kind === 'record' ? (params[`PATH_${v}`] ?? params[v]) : params[v]
  if (raw === undefined) return undefined
  const t = String(raw).trim()
  if (q.kind === 'record' && !t) return undefined
  if (t === 'SKIP') return ''
  return t.slice(0, MAX_ANSWER)
}

export type ConferenceTurn = {
  /** התשובות שנאספו עד כה, לפי מזהה שאלה */
  answers: Record<string, string>
  /** true כשנענו כל השאלות */
  done: boolean
  result: TlResult
}

export function conferenceTurn(params: TlParams, questions: ConferenceQuestion[]): ConferenceTurn {
  if (questions.length === 0) return { answers: {}, done: false, result: goodbye(CLOSED) }
  const answers: Record<string, string> = {}
  for (const q of questions) {
    const a = answerOf(params, q)
    if (a === undefined) {
      const first = Object.keys(answers).length === 0
      const prompt = say(...(first ? [INTRO] : []), q.text)
      const result: TlResult = q.kind === 'record'
        ? { type: 'record', name: varOf(q), max: 90, min: 2, confirm: 'confirmOnly', maskLog: true, files: prompt }
        : askDigits(varOf(q), q.max_digits, prompt, { min: Math.min(q.min_digits, q.max_digits) })
      return { answers, done: false, result }
    }
    answers[q.id] = a
  }
  return { answers, done: true, result: goodbye(THANKS) }
}
