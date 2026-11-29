import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { rateLimit, clientIp, clientIpOrNull, __resetRateLimits } from './rateLimit'

// ⚠️ הבאג שהבדיקות האלה שומרות עליו:
// טופס הרישום הציבורי הוגבל ל-10 רישומים לשעה *לכל IP*. הקהל שלנו גולש דרך
// סינון (NetFree/רימון) ודרך רשתות משותפות, ולכן אלפי משפחות שונות מגיעות
// אלינו מאותה כתובת בדיוק — והמשפחה ה-11 קיבלה "יותר מדי ניסיונות רישום"
// ונחסמה לשעה שלמה, אחרי שכבר מילאה טופס ארוך ואימתה מייל וטלפון.

describe('מסלולי הרישום — ללא הגבלת קצב כלל', () => {
  // הבדיקה קוראת את הקוד עצמו: זו הדרך היחידה לתפוס החזרה של תקרת IP למסלול
  // הרישום בלי להריץ את כל שרשרת ה-Supabase של ה-route.
  const routes = [
    'app/api/portal/public-register/route.ts',
    'app/api/register/route.ts',
  ]

  for (const route of routes) {
    it(`${route} אינו מגביל לפי IP`, () => {
      const src = readFileSync(new URL(`../${route}`, import.meta.url), 'utf8')
      // מתעלמים משורות הערה — התיעוד שם מזכיר את המילה rateLimit בכוונה.
      const code = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
      // 🔴 מה שאסור הוא תקרה *לכל IP* — היא זו שחסמה משפחות לגיטימיות
      // שחולקות כתובת דרך סינון. clientIp/clientIpOrNull הם הסימן לכך.
      expect(code).not.toMatch(/clientIp/)
      // וגם: אין מפתח הגבלה שנגזר מזהות הפונה (ת"ז / מייל / טלפון).
      expect(code).not.toMatch(/rateLimit\s*\(\s*[`'"][^`'"]*\$\{/)
    })
  }

  // ⚠️ גג-על *גלובלי* הוא כן מותר, ואינו סותר את האמור למעלה: הוא מכוון
  // גבוה בהרבה מכל גל רישום אמיתי ולכן שקוף לנרשם לגיטימי, ותפקידו היחיד
  // לעצור הצפה אוטומטית של נקודת קצה שכותבת למסד, שולחת מייל ומפעילה
  // שיחה בתשלום. הבדיקה מוודאת שהוא נשאר גלובלי — מפתח קבוע, בלי IP.
  it('public-register מגן בגג-על גלובלי (מפתח קבוע, לא לפי IP)', () => {
    const src = readFileSync(new URL('../app/api/portal/public-register/route.ts', import.meta.url), 'utf8')
    const code = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
    expect(code).toMatch(/rateLimit\(\s*'public-register:global'/)
  })
})

describe('rateLimit — ספירה בחלון (שאר המסלולים)', () => {
  beforeEach(() => __resetRateLimits())

  it('מתיר בדיוק עד המכסה וחוסם מעבר לה', () => {
    for (let i = 0; i < 5; i++) expect(rateLimit('k', 5, 60_000)).toBe(true)
    expect(rateLimit('k', 5, 60_000)).toBe(false)
  })

  it('מפתחות שונים אינם צורכים זה מהמכסה של זה', () => {
    for (let i = 0; i < 5; i++) rateLimit('a', 5, 60_000)
    expect(rateLimit('a', 5, 60_000)).toBe(false)
    expect(rateLimit('b', 5, 60_000)).toBe(true)
  })

  it('חלון שהסתיים פותח ספירה חדשה', async () => {
    expect(rateLimit('w', 1, 50)).toBe(true)
    expect(rateLimit('w', 1, 50)).toBe(false)
    await new Promise(r => setTimeout(r, 70))
    expect(rateLimit('w', 1, 50)).toBe(true)
  })
})

describe('clientIpOrNull — IP חסר', () => {
  const req = (headers: Record<string, string>) => new Request('https://x.test', { headers })

  // 🔴 אבטחה: הערך ה*אחרון* ולא הראשון.
  //
  // הראשון הוא מה שהלקוח שלח — מחרוזת בשליטתו המלאה. הטסט הקודם דרש
  // אותו במפורש, ולכן קיבע פרצה: כל מגבלת קצב במערכת הייתה ניתנת
  // לעקיפה ע"י שליחת ערך אקראי בכותרת בכל בקשה.
  it('שולף את הכתובת האחרונה מ-x-forwarded-for (זו שה-proxy הוסיף)', () => {
    expect(clientIpOrNull(req({ 'x-forwarded-for': '9.9.9.9, 10.0.0.1' }))).toBe('10.0.0.1')
  })

  it('ערך מזויף מהלקוח אינו גובר על זה שה-proxy הוסיף', () => {
    // התוקף שולח כתובת משלו; ה-proxy מוסיף אחריה את האמיתית.
    expect(clientIpOrNull(req({ 'x-forwarded-for': 'fake-1, fake-2, 203.0.113.7' }))).toBe('203.0.113.7')
  })

  it('מאחורי CloudFront (בלי proxy באמצע): כתובת הגולש שהוא הוסיף גוברת על זיוף, כולל IPv6', () => {
    expect(clientIpOrNull(req({ 'x-forwarded-for': '1.1.1.1, 198.51.100.4' }))).toBe('198.51.100.4')
    expect(clientIpOrNull(req({ 'x-forwarded-for': '1.1.1.1, 2001:db8::7' }))).toBe('2001:db8::7')
  })

  it('כתובת יחידה — מוחזרת כמות שהיא', () => {
    expect(clientIpOrNull(req({ 'x-forwarded-for': '203.0.113.9' }))).toBe('203.0.113.9')
  })

  // 🔴 22.11.2026 (AWS/ALB): x-real-ip נשלט ע"י הלקוח — מתעלמים ממנו.
  // (ב-07.10, על Railway, הוא נקבע בתשתית והועדף. זה כבר לא נכון.)
  it('מתעלם מ-x-real-ip (זיוף מאחורי ALB)', () => {
    expect(clientIpOrNull(req({ 'x-real-ip': '8.8.8.8' }))).toBeNull()
  })

  it('x-real-ip מזויף אינו גובר על הערך שה-ALB הוסיף בסוף השרשרת', () => {
    expect(clientIpOrNull(req({
      'x-forwarded-for': '104.16.0.1, 79.127.178.82',
      'x-real-ip': '203.0.113.50',
    }))).toBe('79.127.178.82')
  })

  it('מחזיר null כשאין כותרת — ולא ערך משותף לכולם', () => {
    // ⚠️ קריטי: 'unknown' מאחד את *כל* הבקשות במערכת לדלי אחד, ואז משתמש
    // אקראי נחסם בגלל עשרה משתמשים אחרים שאין לו איתם דבר. מסלול שחסימה שגויה
    // בו היא הנזק הגדול יבחר לדלג על מגבלת ה-IP במקום לחסום את כולם יחד.
    expect(clientIpOrNull(req({}))).toBeNull()
    expect(clientIpOrNull(req({ 'x-forwarded-for': '   ' }))).toBeNull()
  })

  it('clientIp נשאר תואם-לאחור עבור שאר המסלולים', () => {
    expect(clientIp(req({}))).toBe('unknown')
    expect(clientIp(req({ 'x-forwarded-for': '7.7.7.7' }))).toBe('7.7.7.7')
  })
})
