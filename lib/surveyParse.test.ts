import { describe, it, expect } from 'vitest'
import { stripQuotedReply, parseScores, isForwardedText } from './surveyParse'

describe('stripQuotedReply', () => {
  it('מסיר ציטוט בסגנון Gmail', () => {
    const raw = 'תשובה שלי\n\nOn Sun, Jul 12, 2026 at 9:00 AM היכל החתם סופר <office@x.com> wrote:\n> טקסט ישן'
    expect(stripQuotedReply(raw)).toBe('תשובה שלי')
  })

  it('מסיר שורות שמתחילות ב->', () => {
    expect(stripQuotedReply('חדש\n> ישן\n> עוד ישן')).toBe('חדש')
  })

  it('מסיר ציטוט בעברית', () => {
    const raw = 'הטקסט שלי\n\nבתאריך יום א׳, 12 ביולי 2026, היכל החתם סופר כתב:\nישן'
    expect(stripQuotedReply(raw)).toBe('הטקסט שלי')
  })

  it('מסיר ציטוט Gmail בעברית עם "מאת" (הפורמט שהגיע בפועל)', () => {
    const raw = 'תשובתי\n\nבתאריך יום ג׳, 14 ביולי 2026 ב-23:49 מאת היכל החתם סופר · גמ"ח <g@chasamsofer.info>:\n\n> ההודעה המקורית'
    expect(stripQuotedReply(raw)).toBe('תשובתי')
  })

  it('מסיר חתימת מובייל', () => {
    expect(stripQuotedReply('תודה רבה\n\nSent from my iPhone')).toBe('תודה רבה')
  })

  it('לא נוגע בטקסט נקי', () => {
    expect(stripQuotedReply('סתם טקסט')).toBe('סתם טקסט')
  })
})

describe('parseScores', () => {
  it('פורמט מקף בשורה אחת', () => {
    expect(parseScores('1-8 2-9 3-7 4-10', 4).scores).toEqual({ 1: 8, 2: 9, 3: 7, 4: 10 })
  })

  it('פורמט נקודה בשורות נפרדות', () => {
    expect(parseScores('1. 8\n2. 9\n3. 7\n4. 10', 4).scores).toEqual({ 1: 8, 2: 9, 3: 7, 4: 10 })
  })

  it('פורמט נקודתיים עם פסיקים', () => {
    expect(parseScores('1: 8, 2: 9, 3: 7, 4: 10', 4).scores).toEqual({ 1: 8, 2: 9, 3: 7, 4: 10 })
  })

  it('רק מספרים לפי הסדר', () => {
    expect(parseScores('8 9 7 10', 4).scores).toEqual({ 1: 8, 2: 9, 3: 7, 4: 10 })
  })

  it('דוחה ציון מחוץ לטווח', () => {
    expect(parseScores('1-8 2-15 3-0 4-10', 4).scores).toEqual({ 1: 8, 4: 10 })
  })

  it('דוחה מספר שאלה שלא קיים', () => {
    expect(parseScores('1-8 9-7', 4).scores).toEqual({ 1: 8 })
  })

  it('אוסף טקסט חופשי', () => {
    const r = parseScores('1-9 2-8\nהיה מצוין תודה רבה', 2)
    expect(r.scores).toEqual({ 1: 9, 2: 8 })
    expect(r.freeText).toContain('היה מצוין')
  })

  it('קלט זבל מחזיר ריק', () => {
    expect(parseScores('שלום מה נשמע', 4).scores).toEqual({})
  })

  it('לא מפרש מספר טלפון כציונים', () => {
    expect(parseScores('0501234567', 4).scores).toEqual({})
  })

  it('מתעלם מציטוט', () => {
    const raw = '1-9 2-8 3-9 4-10\n\nOn Sun, Jul 12, 2026 wrote:\n> 1-1 2-1 3-1 4-1'
    expect(parseScores(raw, 4).scores).toEqual({ 1: 9, 2: 8, 3: 9, 4: 10 })
  })

  it('ציונים שמולאו בתוך התבנית, בלי טקסט התבנית ב-freeText', () => {
    const raw = 'דרגו כל שאלה מ-1 (כלל לא מרוצה) עד 10 (מרוצה מאוד). כתבו את הציון אחרי הנקודתיים, ושלחו.\n'
      + '1. הקבלה והליווי בבית ההחלמה: 9\n2. ניקיון החדר: 10\n3. האוכל: \n4. היחס של הצוות:8\nהיה נפלא'
    const r = parseScores(raw, 4)
    expect(r.scores).toEqual({ 1: 9, 2: 10, 4: 8 })
    expect(r.freeText).toBe('היה נפלא')
  })

  it('תבנית שהוחזרה בלי ציונים ⇒ ריק לגמרי', () => {
    const raw = 'דרגו כל שאלה מ-1 (כלל לא מרוצה) עד 10 (מרוצה מאוד).\n1. הקבלה והליווי: \n2. ניקיון החדר:'
    expect(parseScores(raw, 2)).toEqual({ scores: {}, freeText: '' })
  })
})

describe('stripQuotedReply — Gmail באנגלית עם שורה שבורה', () => {
  it('חותך ב-"On Wed, Aug 26, 2026" גם בלי wrote: באותה שורה', () => {
    expect(stripQuotedReply('הקישור לא עובד תודה\nOn Wed, Aug 26, 2026, 12:25 AM היכל <y@x.info>\nwrote:\n> ...')).toBe('הקישור לא עובד תודה')
  })
})

// 🔴 14.12.2026: הודעה שהועברה נשמרת במלואה (נשמרה רק שורת "Forwarded message")
describe('הודעה שהועברה (Forward)', () => {
  const fwdHe = 'תראו מה קיבלתי\n\n---------- הודעה שהועברה ---------\nמאת: מחלקת סיוע <help@chasamsofer.info>\nDate: יום א׳, 13 בדצמ׳ 2026\nSubject: בנוגע לבקשתך\n\nשלום רב, נא לשלוח דף בנק.'
  const fwdEn = '---------- Forwarded message ---------\nFrom: Bank <info@bank.co.il>\nDate: Sun, Dec 13, 2026\n\nאישור ניהול חשבון מצורף.'

  it('Gmail בעברית — נשמר הכול, כולל התוכן שהועבר', () => {
    const out = stripQuotedReply(fwdHe)
    expect(out).toContain('תראו מה קיבלתי')
    expect(out).toContain('הודעה שהועברה')
    expect(out).toContain('נא לשלוח דף בנק')
    expect(isForwardedText(fwdHe)).toBe(true)
  })

  it('Gmail באנגלית ו-Apple Mail', () => {
    expect(stripQuotedReply(fwdEn)).toContain('אישור ניהול חשבון מצורף')
    expect(stripQuotedReply('ראו למטה\n\nBegin forwarded message:\n\nFrom: x@y.com\n\nהתוכן')).toContain('התוכן')
  })

  it('תשובה רגילה עם ציטוט — עדיין נחתכת', () => {
    const reply = 'תודה רבה\n\nבתאריך יום א׳, 13 בדצמ׳ 2026 ב-20:32 מאת מחלקת סיוע <help@chasamsofer.info>:\n> שלום רב'
    expect(stripQuotedReply(reply)).toBe('תודה רבה')
    expect(isForwardedText(reply)).toBe(false)
  })

  it('העברה בתוך הציטוט של תשובה — התשובה נחתכת כרגיל', () => {
    const reply = 'מאושר\n\nOn Sun, Dec 13, 2026 at 8:32 PM Help <help@x.com> wrote:\n> ---------- Forwarded message ---------\n> בלה'
    expect(stripQuotedReply(reply)).toBe('מאושר')
  })
})
