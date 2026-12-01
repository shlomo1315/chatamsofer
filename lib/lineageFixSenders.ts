import { DEPARTMENTS } from './departments'

// כתובות שולחות מותרות ל"בדוק מצב תיקון": כתובת t (ברירת המחדל) ותיבות המחלקות הקבועות.
// השרת מקבל מהלקוח רק כתובת מהרשימה הזו, כל ערך אחר נדחה.
export const FIX_DEFAULT_SENDER = 't@chasamsofer.info'

export type FixSender = { email: string; label: string }

export const FIX_SENDERS: FixSender[] = [
  { email: FIX_DEFAULT_SENDER, label: 't' },
  ...Object.values(DEPARTMENTS)
    .filter(d => d.email.toLowerCase() !== FIX_DEFAULT_SENDER)
    .map(d => ({ email: d.email.toLowerCase(), label: d.label })),
]

/** הכתובת מהרשימה המותרת (בלי הבדל אותיות), או null אם אינה מותרת. ריק → ברירת המחדל. */
export function allowedFixSender(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return FIX_DEFAULT_SENDER
  if (typeof v !== 'string') return null
  const e = v.trim().toLowerCase()
  return FIX_SENDERS.some(s => s.email === e) ? e : null
}

const SIGN = 'בברכה, איגוד צאצאי החתם סופר'

/** מוסיף לנוסח המענה את ההערה הקבועה (עם כתובת השולח שנבחרה), מעל החתימה. */
export function withRecheckNote(text: string, senderEmail: string): string {
  const note = `שימו לב: במידה והדור שצוין על ידכם אכן תקין, שלחו שוב מייל מסודר לכתובת ${senderEmail} עם פירוט מלא ומדויק, ונבדוק זאת שוב.`
  const lines = text.split('\n')
  if (lines[lines.length - 1] === SIGN) return [...lines.slice(0, -1), note, SIGN].join('\n')
  return `${text}\n${note}`
}

/** משפט האזהרה המודגש בנוסח המענה. בטקסט הוא עטוף ב-** (סימון הדגשה), ובמסך ובמייל מוצג מודגש. */
export const FIX_BOLD_WARNING = 'שימו לב! במידה ואתם מזינים דור ידני כשיש כבר את השם בתוך המערכת באותו דור המערכת תדחה אוטומטית את הבקשה שלכם!!!'

/** מפרק שורה לקטעים רגילים ומודגשים לפי סימון **. */
export function splitBold(line: string): { text: string; bold: boolean }[] {
  return line.split('**').map((text, i) => ({ text, bold: i % 2 === 1 })).filter(p => p.text)
}

/** הנוסח בלי סימוני ההדגשה (טקסט רגיל להעתקה). */
export function plainReply(text: string): string {
  return text.replace(/\*\*/g, '')
}
