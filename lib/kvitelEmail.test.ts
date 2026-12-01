import { describe, it, expect } from 'vitest'
import { stripYedaPhoneNoise, decodeEntities, classifyKvitelMail, detectKvitelEmail, guessRequestType, isAutoReplyMail, isKvitelMailbox, parseKvitelEmailText } from './kvitelEmail'

describe('kvitelEmail', () => {
  it('isKvitelMailbox', () => {
    expect(isKvitelMailbox(['office@chasamsofer.info', 'K@chasamsofer.info'])).toBe(true)
    expect(isKvitelMailbox(['office@chasamsofer.info'])).toBe(false)
  })

  it('isKvitelMailbox: גם הדומיין .co.il, k+משהו@, וכתובת בתוך <...>', () => {
    expect(isKvitelMailbox(['k@chasamsofer.co.il'])).toBe(true)
    expect(isKvitelMailbox(['K+shmot@chasamsofer.info'])).toBe(true)
    expect(isKvitelMailbox(['"קוויטל" <k+x@chasamsofer.co.il>'])).toBe(true)
    expect(isKvitelMailbox(['kk@chasamsofer.info', 'k@gmail.com', 'kosher@chasamsofer.info'])).toBe(false)
  })

  it('isAutoReplyMail: רק תשובה אוטומטית ו"תודה" בלבד', () => {
    const m = { subject: 'שמות', text: 'משה', fromEmail: 'a@gmail.com' }
    expect(isAutoReplyMail({ ...m, fromEmail: 'MAILER-DAEMON@x.com' })).toBe(true)
    expect(isAutoReplyMail({ ...m, subject: 'Automatic reply: שמות' })).toBe(true)
    expect(isAutoReplyMail({ ...m, text: 'תודה רבה!' })).toBe(true)
    expect(isAutoReplyMail({ ...m, text: 'תודה רבה!', hasFiles: true })).toBe(false)
    expect(isAutoReplyMail({ ...m, text: 'תודה, נא להוסיף את דוד בן לאה' })).toBe(false)
    expect(isAutoReplyMail({ ...m, text: '' })).toBe(false)
  })

  it('תשובה (Re:) עם ציטוט: רק התוכן החדש מפוענח', () => {
    const p = parseKvitelEmailText('Re: קויטל', 'דוד בן לאה\n\nOn Mon, 3 Nov 2026 someone wrote:\n> משה בן שרה')
    expect(p.lines.map(l => l.name)).toEqual(['דוד'])
    const o = parseKvitelEmailText('RE: קויטל', 'דוד בן לאה\nמאת: יוסי\nמשה בן שרה')
    expect(o.lines.map(l => l.name)).toEqual(['דוד'])
  })

  it('guessRequestType', () => {
    expect(guessRequestType('- לרפואה שלמה')).toEqual({ requestType: 'refua', requestNote: null })
    expect(guessRequestType('לזיווג הגון בקרוב')).toEqual({ requestType: 'zivug', requestNote: null })
    expect(guessRequestType('לשלום בית')).toEqual({ requestType: 'other', requestNote: 'לשלום בית' })
    expect(guessRequestType('  ')).toBeNull()
  })

  it('מפענח שורות בתבנית, עם בקשה לכל שורה', () => {
    const p = parseKvitelEmailText('שמות', 'שלום רב,\n1. מאיר בן פעשא לאה - לרפואה שלימה\nשרה בת רחל לזיווג הגון\nבברכה\n--\nמשה כהן')
    expect(p.lines).toEqual([
      { name: 'מאיר', relation: 'ben', parentName: 'פעשא לאה', requestType: 'refua', requestNote: null },
      { name: 'שרה', relation: 'bat', parentName: 'רחל', requestType: 'zivug', requestNote: null },
    ])
    expect(p.flags).toEqual([null, null])
    expect(p.leftover).toEqual([])
  })

  it('בקשה כללית מהנושא, ובלי בקשה בכלל — נשאר בלי בקשה', () => {
    expect(parseKvitelEmailText('לרפואה שלמה', 'יעקב בן מרים').lines[0].requestType).toBe('refua')
    const none = parseKvitelEmailText('שמות', 'יעקב בן מרים')
    expect(none.lines[0].requestType).toBe('')
    expect(none.flags[0]).toBeNull()
  })

  it('כמה שמות בשורה אחת, וטקסט שלא פוענח נשמר ב-leftover', () => {
    const p = parseKvitelEmailText('', 'לרפואה שלימה:\nמאיר בן לאה, שרה בת רחל\nהבן שלי שחולה')
    expect(p.lines.map(l => l.name)).toEqual(['מאיר', 'שרה'])
    expect(p.leftover).toEqual(['הבן שלי שחולה'])
  })

  it('קיצורים מהמיילים האמיתיים: לזיווה"ג, לרפו"ש, לזש"ק', () => {
    const p = parseKvitelEmailText('ברצוני לשלוח קויטל לציון זקננו החתם סופר זצוק"ל',
      'חנה בת יטל לזיווה"ג\nשמואל זאנוויל בן מרים איידל לזיווה"ג\nמשה בן שרה לרפו"ש\nדוד בן לאה לזש"ק')
    expect(p.lines.map(l => [l.name, l.parentName, l.requestType])).toEqual([
      ['חנה', 'יטל', 'zivug'], ['שמואל זאנוויל', 'מרים איידל', 'zivug'], ['משה', 'שרה', 'refua'], ['דוד', 'לאה', 'zera'],
    ])
    expect(p.flags).toEqual([null, null, null, null])
  })

  it('ישויות HTML בגוף מפוענחות', () => {
    expect(parseKvitelEmailText('', 'משה בן שרה לרפו&quot;ש').lines[0].requestType).toBe('refua')
    expect(decodeEntities('זצוק&quot;ל &#39;א&#39; &amp;')).toBe('זצוק"ל \'א\' &')
  })

  it('זיהוי מייל קוויטל לפי תיבה או נושא', () => {
    const isOrgAddr = (a: string) => /@chasamsofer\.info$/.test(a)
    const base = { recipients: ['m@chasamsofer.info'], fromEmail: 'ytigross@gmail.com', isOrgAddr }
    expect(detectKvitelEmail({ ...base, subject: 'ברצוני לשלוח קויטל לציון' })).toBe('subject')
    expect(detectKvitelEmail({ ...base, subject: 'קוויטל' })).toBe('subject')
    expect(detectKvitelEmail({ ...base, subject: 'Re: קויטל' })).toBe('subject')
    expect(detectKvitelEmail({ ...base, subject: 'השב: קויטל' })).toBe('subject')
    expect(detectKvitelEmail({ ...base, subject: 'Fwd: קויטל' })).toBeNull()
    expect(detectKvitelEmail({ ...base, subject: 'TR: קויטל' })).toBeNull()
    expect(detectKvitelEmail({ ...base, subject: 'קויטל', fromEmail: 'office@chasamsofer.info' })).toBeNull()
    expect(detectKvitelEmail({ ...base, subject: 'שאלה' })).toBeNull()
    expect(detectKvitelEmail({ ...base, recipients: ['k@chasamsofer.info'], subject: 'שמות' })).toBe('mailbox')
  })

  it('זיהוי לפי תוכן רק כשהתיבה לא מזוהה (Google מוסר רק את copy@)', () => {
    const isOrgAddr = (a: string) => /@chasamsofer\.info$/.test(a)
    const base = { recipients: ['copy@in.chasamsofer.info'], fromEmail: 'ytigross@gmail.com', isOrgAddr, subject: 'שמות' }
    const names = 'משה בן שרה - רפואה\nדוד בן חנה - פרנסה'
    expect(detectKvitelEmail({ ...base, text: names, unresolvedMailbox: true })).toBe('content')
    expect(detectKvitelEmail({ ...base, text: names, unresolvedMailbox: false })).toBeNull()
    expect(detectKvitelEmail({ ...base, text: names })).toBeNull()
    expect(detectKvitelEmail({ ...base, text: 'שלום, מתי פתוח המשרד?', unresolvedMailbox: true })).toBeNull()
    expect(detectKvitelEmail({ ...base, subject: 'Fwd: שמות', text: names, unresolvedMailbox: true })).toBeNull()
    expect(detectKvitelEmail({ ...base, fromEmail: 'office@chasamsofer.info', text: names, unresolvedMailbox: true })).toBeNull()
  })

  it('פילוח סוג המייל', () => {
    const n = (names: number, o: object = {}) => classifyKvitelMail({ names, hasRecording: false, hasFiles: false, auto: false, ...o })
    expect(n(3)).toBe('names')
    expect(n(0, { auto: true })).toBe('auto')
    expect(n(0, { hasRecording: true })).toBe('phone')
    expect(n(0, { hasFiles: true })).toBe('attachment')
    expect(n(0)).toBe('unclear')
  })

  it('מתעלם מציטוט של מייל קודם', () => {
    expect(parseKvitelEmailText('', 'מאיר בן לאה - הצלחה\n> דוד בן חנה - פרנסה').lines).toHaveLength(1)
  })
})

describe('kvitelEmail: טקסט חופשי', () => {
  it('משפט שנבלע בשם האם נשאר ל-AI ומסומן', () => {
    const p = parseKvitelEmailText('קויטל', 'אשמח אם תוכלו להעביר השם, נתן צבי בן שרה מלכה לתפילה בציון הקדוש')
    expect(p.leftover).toHaveLength(1)
    expect(p.flags[0]).toContain('שם האם ארוך')
  })
})

describe('kvitelEmail: רעש של ידע פון', () => {
  const mail = [
    'הקלטה: kvitel-0501234567.wav',
    'שמעון בן רחל - לרפואה שלימה',
    'הגדרות השאלון: https://app.yeda-phone.com/learning/sclasstest/123/settings',
    'לצפיה בתוצאות השאלון <https://app.yeda-phone.com/learning/sclasstest/123/results>',
    '',
    'נשלח ע"י חברת ידע פון - מערכות טלפוניה מתקדמות',
    'https://yeda-phone.co.il/',
  ].join('\n')

  it('מסיר קישורים וחתימה ומשאיר את התוכן', () => {
    expect(stripYedaPhoneNoise(mail)).toBe('הקלטה: kvitel-0501234567.wav\nשמעון בן רחל - לרפואה שלימה')
  })
  it('קישור בתוך שורת תוכן מוסר בלי למחוק את השורה', () => {
    expect(stripYedaPhoneNoise('דוד בן שרה [https://app.yeda-phone.com/x] לפרנסה')).toBe('דוד בן שרה  לפרנסה')
  })
  it('טקסט רגיל לא משתנה', () => {
    const t = 'משה בן שרה\n\n\nלרפואה'
    expect(stripYedaPhoneNoise(t)).toBe(t)
  })
  it('אחרי הניקוי המייל עדיין מפוענח', () => {
    const r = parseKvitelEmailText('קוויטל', stripYedaPhoneNoise(mail))
    expect(r.lines.map(l => l.name)).toContain('שמעון')
  })
})

describe('stripYedaPhoneNoise: כותרת הודעה מועברת', () => {
  it('מסיר שולח, כתובות מייל וחתימה', () => {
    const t = '---------- Forwarded message ---------\nמאת: ידע - פון <noreply@yeda-phone.co.il>\nאל: a@gmail.com\n\nמשה בן שרה - לרפואה\n\nידע - פון תא קולי'
    const out = stripYedaPhoneNoise(t)
    expect(out).toBe('משה בן שרה - לרפואה')
  })
})
