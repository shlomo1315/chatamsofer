// ─────────────────────────────────────────────────────────────────────────────
// פרסור תשובות משוב שנשלחו כטקסט בגוף מייל חוזר.
// גמיש בכוונה — היולדת לא אמורה לזכור פורמט מדויק.
// ─────────────────────────────────────────────────────────────────────────────

// סימנים לתחילת ציטוט של המייל המקורי. בלי חיתוך כאן, המייל שלנו
// היה נכנס לתוך השובר במקום הטקסט שהיא כתבה.
const QUOTE_MARKERS: RegExp[] = [
  /^On .+ wrote:/im,
  // Gmail בעברית: "בתאריך יום א׳, 12 ביולי 2026 ב-23:21 מאת היכל החתם סופר <...>"
  // שים לב: Gmail מייצר "מאת", לא "כתב" — הרג'קס חייב לתפוס את שניהם.
  // ⚠️ בלי עוגן ^: Gmail מקדים לשורה תווי ציטוט (>) וסימוני כיווניות (RLM),
  // ואז העוגן לא תואם והציטוט נשאר בגוף ההודעה. גם ההגבלה ל-80 תווים הוסרה —
  // הכותרת בעברית ארוכה יותר ("בתאריך יום ג׳, 14 ביולי 2026 ב-23:49 מאת ...").
  // אחרי "כתב" מגיעות נקודתיים ולא רווח ("…סופר כתב:"), אחרי "מאת" מגיע רווח
  // ("מאת היכל…") — שניהם חייבים להיתפס.
  /בתאריך\s[\s\S]{0,160}?(מאת|כתב)[\s:]/im,
  /^ב.{0,60}?\s(מאת|כתב)[\s:]/im,
  /^-{2,}\s*Original Message/im,
  /^_{5,}$/m,
  /^-{5,}$/m,
  /^From:\s/im,
  /^מאת:\s/im,
  /^Sent from my /im,
  /^נשלח מ/im,
  // Gmail באנגלית כשהשורה נשברה לפני "wrote:" ("On Wed, Aug 26, 2026, 12:25 AM <שם>\n...wrote:")
  /(^|\s)On (Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d{1,2}, \d{4}/m,
  // שורה שכולה כתובת מייל בסוגריים משולשים — תחילת ציטוט אצל חלק מהלקוחות
  /^\s*<[^>]+@[^>]+>\s*$/m,
]

/**
 * 🔴 14.12.2026 (שלמה): הודעה שהועברה (Forward) נשמרת במלואה.
 * כותרת ההעברה של Gmail ("---------- Forwarded message ---------" / "---------- הודעה שהועברה ---------")
 * מכילה "מאת:" / "From:", והחיתוך מחק את כל מה שהועבר — נשמרה רק שורת הכותרת.
 * Apple Mail: "Begin forwarded message:" / "התחלת הודעה שהועברה:".
 */
const FORWARD_MARKER = /^[\s‎‏‪-‮>]*(?:-{3,}\s*(?:Forwarded message|הודעה שהועברה|הודעה מועברת)\s*-{3,}|Begin forwarded message:|התחלת הודעה שהועברה:)/im

/** האם הטקסט הוא הודעה שהועברה (ולא תשובה רגילה עם ציטוט). */
export function isForwardedText(raw: string): boolean {
  return FORWARD_MARKER.test(String(raw ?? '').replace(/\r\n/g, '\n'))
}

/** מסיר את הציטוט של המייל המקורי מתוך תשובה. הודעה שהועברה נשמרת במלואה. */
export function stripQuotedReply(raw: string): string {
  let text = String(raw ?? '').replace(/\r\n/g, '\n')

  // חיתוך בנקודת הציטוט המוקדמת ביותר
  let cut = text.length
  for (const re of QUOTE_MARKERS) {
    const m = text.match(re)
    if (m?.index !== undefined && m.index < cut) cut = m.index
  }
  // העברה שמתחילה לפני הציטוט הראשון ⇒ זו הודעה שהועברה ולא תשובה: שומרים הכול
  const fwd = text.match(FORWARD_MARKER)
  if (fwd?.index !== undefined && fwd.index <= cut) return text.replace(/\n{3,}/g, '\n\n').trim()
  text = text.slice(0, cut)

  // הסרת שורות ציטוט (">")
  text = text
    .split('\n')
    .filter(line => !/^\s*>/.test(line))
    .join('\n')

  return text.trim()
}

const MIN_SCORE = 1
const MAX_SCORE = 10
/** שורת שאלה מהתבנית: "<מספר>. <טקסט>: <ציון אופציונלי>". */
const TEMPLATE_LINE = /^[\s‎‏‪-‮]*([1-9])\s*[.)]\s+[^\n:]{3,}[:：]\s*(10|[1-9])?\s*[‎‏‪-‮]*$/

export interface ParsedSurvey {
  scores: Record<number, number> // מספר השאלה → ציון
  freeText: string
}

/**
 * מחלץ ציונים 1–10 מטקסט חופשי.
 * תומך: "1-8 2-9" · "1. 8" · "1: 8" · "8 9 7 10" (רק אם הכמות תואמת בדיוק).
 * שורות שאינן ציונים נאספות ל-freeText.
 */
export function parseScores(text: string, count: number): ParsedSurvey {
  const clean = stripQuotedReply(text)
  const scores: Record<number, number> = {}

  // דפוס מפורש: <מספר שאלה><מפריד><ציון>
  const explicit = /(?:^|[\s,;])([1-9])\s*[-–.:)]\s*(10|[1-9])(?=$|[\s,;])/g
  let m: RegExpExecArray | null
  while ((m = explicit.exec(clean)) !== null) {
    const q = Number(m[1])
    const v = Number(m[2])
    if (q >= 1 && q <= count && v >= MIN_SCORE && v <= MAX_SCORE) scores[q] = v
  }

  // 🔴 ציון בתוך התבנית שלנו: "1. הקבלה והליווי בבית ההחלמה: 9" — היולדת ממלאת
  // אחרי הנקודתיים כמו שהתבקשה. הדפוס המפורש למעלה לא תפס את זה (טקסט בין המספרים).
  for (const line of clean.split('\n')) {
    const t = line.match(TEMPLATE_LINE)
    if (!t || !t[2]) continue
    const q = Number(t[1]), v = Number(t[2])
    if (q >= 1 && q <= count && v >= MIN_SCORE && v <= MAX_SCORE && scores[q] === undefined) scores[q] = v
  }

  // נפילה אחורה: רשימת מספרים בלבד, בכמות שתואמת בדיוק את מספר השאלות.
  // הבדיקה המדויקת חיונית — אחרת מספר טלפון ייקרא בטעות כציונים.
  if (Object.keys(scores).length === 0) {
    const hasOtherContent = clean.replace(/[\d\s,.\-–:)]/g, '').length > 0
    if (!hasOtherContent) {
      const nums = clean.match(/\b(10|[1-9])\b/g)
      if (nums && nums.length === count) {
        nums.forEach((n, i) => { scores[i + 1] = Number(n) })
      }
    }
  }

  // טקסט חופשי: שורות שאינן ציונים בלבד
  const freeText = clean
    .split('\n')
    .filter(line => {
      const t = line.trim()
      if (!t) return false
      // שורות התבנית שלנו (הוראה + שאלה ממוספרת עם/בלי ציון) אינן טקסט של היולדת
      if (TEMPLATE_LINE.test(t) || /דרגו כל שאלה|כתבו את הציון אחרי/.test(t)) return false
      return !/^[\d\s\-–.:,)]+$/.test(t)
    })
    .join('\n')
    .trim()

  return { scores, freeText }
}
