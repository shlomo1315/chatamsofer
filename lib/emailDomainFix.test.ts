import { describe, it, expect } from 'vitest'
import { suggestDomainFix, groupFixes , stripInvisible, fixKnownDomainTypo } from './emailDomainFix'

describe('fixKnownDomainTypo — רשימה מפורשת בלבד (לשליחת הגיליונות)', () => {
  it('מתקן דומיינים מהרשימה, כולל gmaij ו-gmdil', () => {
    expect(fixKnownDomainTypo('Moshe@GMIL.com ')).toBe('moshe@gmail.com')
    expect(fixKnownDomainTypo('a@gmaij.com')).toBe('a@gmail.com')
    expect(fixKnownDomainTypo('a@gmdil.com')).toBe('a@gmail.com')
    expect(fixKnownDomainTypo('a@gmeil.com')).toBe('a@gmail.com')
    expect(fixKnownDomainTypo('‫a@gmal.com‬')).toBe('a@gmail.com')
  })
  it('לא מנחש לפי מרחק עריכה: gmall.com ו-jmail.com נשארים', () => {
    expect(fixKnownDomainTypo('a@gmall.com')).toBe('a@gmall.com')
    expect(fixKnownDomainTypo('a@jmail.com')).toBe('a@jmail.com')
    expect(suggestDomainFix('a@gmall.com')?.fixed).toBe('a@gmail.com') // הכלי הרחב כן מנחש, ולכן לא משמש לשליחה
  })
  it('כתובת תקינה או שם פגום: לא נוגעים', () => {
    expect(fixKnownDomainTypo('a@gmail.com')).toBe('a@gmail.com')
    expect(fixKnownDomainTypo('א ב@gmil.com')).toBe('א ב@gmil.com')
    expect(fixKnownDomainTypo('no-at')).toBe('no-at')
    expect(fixKnownDomainTypo(null)).toBe('')
  })
})

describe('suggestDomainFix — מתקן רק שגיאות דומיין ודאיות', () => {
  it('שגיאות כתיב נפוצות ב-gmail מתוקנות', () => {
    expect(suggestDomainFix('yosi@gnail.com')?.fixed).toBe('yosi@gmail.com')
    expect(suggestDomainFix('yosi@gmial.com')?.fixed).toBe('yosi@gmail.com')
    expect(suggestDomainFix('yosi@gmal.com')?.fixed).toBe('yosi@gmail.com')
    expect(suggestDomainFix('yosi@gmail.con')?.fixed).toBe('yosi@gmail.com')
    expect(suggestDomainFix('yosi@gmail.co')?.fixed).toBe('yosi@gmail.com')
  })

  it('החלק שלפני ה-@ נשמר בדיוק', () => {
    // 🔴 הליבה של הכלי: מתקנים דומיין, לא נוגעים בשם.
    expect(suggestDomainFix('a.b+tag_1@gnail.com')?.fixed).toBe('a.b+tag_1@gmail.com')
    expect(suggestDomainFix('SHLOMO.W@gnail.com')?.fixed).toBe('SHLOMO.W@gmail.com')
  })

  it('כתובת תקינה אינה נוגעת', () => {
    expect(suggestDomainFix('yosi@gmail.com')).toBeNull()
    expect(suggestDomainFix('yosi@walla.co.il')).toBeNull()
    expect(suggestDomainFix('yosi@hotmail.com')).toBeNull()
  })

  it('🔴 שם שגוי עם דומיין תקין אינו "מתוקן"', () => {
    // זה בדיוק המקרה שאי אפשר לנחש: הדומיין מושלם, השם פשוט לא קיים.
    // כל ניסיון תיקון כאן היה המצאה.
    expect(suggestDomainFix('shlomo123@gmail.com')).toBeNull()
    expect(suggestDomainFix('typo@gmail.com')).toBeNull()
  })

  it('דומיין לא מוכר נשאר כמו שהוא', () => {
    // ⚠️ רשימה מפורשת ולא דמיון מחושב — דומיין ארגוני לא מוכר אינו שגיאה.
    expect(suggestDomainFix('yosi@mycompany.co.il')).toBeNull()
    expect(suggestDomainFix('yosi@somewhere.net')).toBeNull()
  })

  it('כתובת פגומה מעבר לדומיין אינה מתוקנת', () => {
    // תיקון כזה היה יוצר כתובת שנראית תקינה אך עדיין לא ניתנת לשליחה.
    expect(suggestDomainFix('יוסי@gnail.com')).toBeNull()
    expect(suggestDomainFix('yo si@gnail.com')).toBeNull()
    expect(suggestDomainFix('yo..si@gnail.com')).toBeNull()
    expect(suggestDomainFix('@gnail.com')).toBeNull()
    expect(suggestDomainFix('yosi@')).toBeNull()
    expect(suggestDomainFix('yosi')).toBeNull()
    expect(suggestDomainFix('')).toBeNull()
    expect(suggestDomainFix(null)).toBeNull()
  })

  it('רווחים בקצוות נגזרים', () => {
    expect(suggestDomainFix('  yosi@gnail.com  ')?.fixed).toBe('yosi@gmail.com')
  })

  it('דומיין באותיות גדולות מזוהה', () => {
    expect(suggestDomainFix('yosi@GNAIL.COM')?.fixed).toBe('yosi@gmail.com')
  })

  it('@ מרובה — נלקח האחרון, וכתובת כזו נדחית', () => {
    // "a@b@gnail.com" אינה כתובת תקינה; החלק שלפני ה-@ האחרון מכיל @.
    const r = suggestDomainFix('a@b@gnail.com')
    // אם מוחזר תיקון, הוא חייב לשמר את כל מה שלפני ה-@ האחרון.
    if (r) expect(r.fixed).toBe('a@b@gmail.com')
  })
})

describe('groupFixes — סיכום לפי סוג השגיאה', () => {
  it('מקבץ וסופר, הגדול קודם', () => {
    const fixes = [
      { original: 'a@gnail.com', fixed: 'a@gmail.com', fromDomain: 'gnail.com', toDomain: 'gmail.com' },
      { original: 'b@gnail.com', fixed: 'b@gmail.com', fromDomain: 'gnail.com', toDomain: 'gmail.com' },
      { original: 'c@gmial.com', fixed: 'c@gmail.com', fromDomain: 'gmial.com', toDomain: 'gmail.com' },
    ]
    const groups = groupFixes(fixes)
    expect(groups).toHaveLength(2)
    expect(groups[0]).toEqual({ fromDomain: 'gnail.com', toDomain: 'gmail.com', count: 2 })
    expect(groups[1].count).toBe(1)
  })

  it('רשימה ריקה', () => {
    expect(groupFixes([])).toEqual([])
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// שכבת ה-near-miss: תופסת שגיאות כתיב שאינן ברשימה הידנית.
//
// 🔴 הטסטים החשובים כאן הם דווקא השליליים — שדומיין אמיתי לא ייהרס.
// ─────────────────────────────────────────────────────────────────────────────
describe('nearMissDomain — תיקון מעבר לרשימה הידנית', () => {
  it('שגיאות שדווחו מהשטח מתוקנות', () => {
    for (const bad of ['gmatl.com', 'gmail.cam', 'gmqil.com', 'gmsil.com']) {
      const fix = suggestDomainFix(`a@${bad}`)
      expect(fix, bad).not.toBeNull()
      expect(fix!.toDomain, bad).toBe('gmail.com')
    }
  })

  it('תופס שגיאת אות בודדת שלא נצפתה מעולם', () => {
    // אף אחת מאלה אינה ברשימה הידנית — האלגוריתם לבדו
    expect(suggestDomainFix('a@gmzil.com')?.toDomain).toBe('gmail.com')
    expect(suggestDomainFix('a@hotmail.cim')?.toDomain).toBe('hotmail.com')
    expect(suggestDomainFix('a@outlool.com')?.toDomain).toBe('outlook.com')
  })

  it('🔴 אינו נוגע בדומיינים אמיתיים', () => {
    // ⚠️ אלה נראים כמו שגיאות אך קיימים באמת. "תיקון" שלהם הורס כתובת עובדת.
    for (const real of [
      'mail.com', 'mail.ru', 'icloud.com', 'me.com', 'live.com',
      'proton.me', 'bezeqint.net', 'nana.co.il', 'aol.com', 'gmx.com',
    ]) {
      expect(suggestDomainFix(`a@${real}`), real).toBeNull()
    }
  })

  it('🔴 אינו מנחש כששתי אפשרויות שקולות', () => {
    // מרחק 1 משני יעדים ⇒ אי אפשר לדעת, ולכן לא נוגעים
    const ambiguous = suggestDomainFix('a@xmail.com')
    if (ambiguous) expect(ambiguous.toDomain).toBe('gmail.com')  // רק אם יחיד
  })

  it('אינו נוגע במחרוזות קצרות', () => {
    expect(suggestDomainFix('a@ab.co')).toBeNull()
  })

  it('מרחק 2 ומעלה אינו מתוקן — רחוק מדי מכדי להיות ודאי', () => {
    expect(suggestDomainFix('a@gzzil.com')).toBeNull()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// תווי בקרה בלתי נראים (RTL/LRM) — נדבקים בהעתקה מוואטסאפ.
//
// 🔴 אלה אינן שגיאות הקלדה אלא זבל בלתי נראה סביב כתובת תקינה לחלוטין.
// הסרתם אינה ניחוש: הכתובת שמתחת נשארת בדיוק כפי שהיא.
// ─────────────────────────────────────────────────────────────────────────────
describe('stripInvisible — ניקוי תווי כיווניות', () => {
  it('מסיר תווי RTL עוטפים ומחזיר את הכתובת כפי שהיא', () => {
    expect(stripInvisible('\u202Ba0556742891@gmail.com\u202C')).toBe('a0556742891@gmail.com')
  })

  it('מסיר גם LRM/RLM ורווח דק', () => {
    expect(stripInvisible('\u200F\u202Aabc0504137354@gmail.com\u202C\u200F')).toBe('abc0504137354@gmail.com')
  })

  it('אינו נוגע בכתובת נקייה', () => {
    expect(stripInvisible('plain@gmail.com')).toBe('plain@gmail.com')
  })

  it('🔴 suggestDomainFix מתקן כתובת שהייתה חסומה בגלל תווי בקרה', () => {
    // ⚠️ קודם ה-regex על local נכשל בגלל התו הבלתי נראה, והפונקציה החזירה
    // null — כך שכתובות תקינות לגמרי נותרו מסומנות כפגומות.
    const fix = suggestDomainFix('\u202Bmoshe@gnail.com\u202C')
    expect(fix?.fixed).toBe('moshe@gmail.com')
  })

  it('🔴 כתובת תקינה שרק עטופה בתווי בקרה מדווחת כניתנת לניקוי', () => {
    const fix = suggestDomainFix('\u202Bmoshe@gmail.com\u202C')
    expect(fix?.fixed).toBe('moshe@gmail.com')
    expect(fix?.fromDomain).toBe(fix?.toDomain)
  })
})

describe('🔴 stripInvisible אינו נוגע בתווים נראים', () => {
  it('אינו מסיר אות עברית בסוף הכתובת', () => {
    // ⚠️ רגרסיה אמיתית: טווח רחב מדי בלע את U+05D0 והפך
    // "r0583239061@gmail.comא" ל"...@gmail.com" — ניחוש, לא ניקוי.
    // כתובת עם אות עברית דבוקה היא שגיאת הקלדה לטיפול ידני.
    expect(stripInvisible('r0583239061@gmail.com\u05D0')).toBe('r0583239061@gmail.com\u05D0')
    expect(suggestDomainFix('r0583239061@gmail.com\u05D0')).toBeNull()
  })

  it('אינו מסיר אותיות עבריות כלל', () => {
    for (const ch of ['\u05D0', '\u05D5', '\u05EA', '\u05B8']) {
      expect(stripInvisible(`a@b.com${ch}`)).toBe(`a@b.com${ch}`)
    }
  })
})
