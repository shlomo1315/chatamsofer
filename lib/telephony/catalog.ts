// קטלוג השלוחות של המרכזיה: מקור אחד למסך הניהול (מפת השיחה, המקשים ומקורות הנוסחים).
// שלוחות ה-webhook עצמן מוגדרות ב-tree.ts (SYSTEM_EXTS), והטיפול בשיחה ב-index.ts.
import { SYSTEM_EXTS } from './tree'
import type { TelephonySystemId } from './types'

/** מקור הנוסחים הניתנים לעריכה (נתיב ה-API שלהם). שלוחה בלי מקור = הנוסח כתוב בקוד. */
export type MessageSource = 'menu' | 'holiday' | 'maternity' | 'bookfair'
export const SOURCE_API: Record<MessageSource, string> = {
  menu: '/api/admin/phone/menu',
  holiday: '/api/admin/phone/holiday',
  maternity: '/api/admin/phone/maternity',
  bookfair: '/api/admin/phone/book-fair',
}

export type ExtInfo = {
  sys: TelephonySystemId
  ext: string
  name: string
  how: string
  what: string
  source?: MessageSource
  keys: [key: string, text: string][]
}

export const SYSTEM_LABELS: Record<TelephonySystemId, string> = {
  main: 'מערכת ראשית', yerid: 'יריד ספרים', distributors: 'מפיצים', matchmakers: 'היכל החתם סופר (מספר הכינוס)', kvitel: 'קוויטלאך וחלוקת הש"ס',
}

const INFO: Omit<ExtInfo, 'name'>[] = [
  { sys: 'main', ext: 'menu', how: 'כל שיחה נכנסת', what: 'ברכה ותפריט: 1 חגים, 2 יולדות, 9 הודעה כללית', source: 'menu',
    keys: [['1', 'חלוקות חגים'], ['2', 'יולדות'], ['9', 'הודעה כללית ואז ניתוק'], ['שגוי', 'חזרה על התפריט']] },
  { sys: 'main', ext: 'holidays', how: 'תפריט ראשי · 1', what: 'עכשיו (שלב בחירת מוקדים): בחירת מוקד וזכאות', source: 'holiday',
    keys: [['1', 'בחירת מוקד (בשלב רישום: רישום)'], ['2', 'בדיקת זכאות'], ['3', 'המוקד שלי (לא מוכרז עכשיו)'], ['4', 'הודעות כלליות (לא מוכרז עכשיו)'], ['5', 'שובר בפקס (לא מוכרז עכשיו)']] },
  { sys: 'main', ext: 'maternity', how: 'תפריט ראשי · 2', what: 'זיהוי לפי טלפון, ואז חיבור כרטיס או קבלת השוברים במייל או בפקס', source: 'maternity',
    keys: [['1', 'חיבור כרטיס (ואז 1 אישור המספר, 2 תיקון)'], ['2', 'שוברים במייל'], ['3', 'שוברים בפקס']] },
  { sys: 'main', ext: 'otp', how: 'שיחה יוצאת', what: 'מקריאה קוד אימות לנרשם', keys: [] },
  { sys: 'main', ext: 'kvitel', how: 'שלוחה ישירה', what: 'קליטת קוויטלאך בהקלדה', keys: [] },
  { sys: 'main', ext: 'center-load', how: 'הוסרה מהתפריט (#589): הטעינה החודשית רצה אוטומטית', what: 'טעינת כרטיסי מוקדים', keys: [] },
  { sys: 'yerid', ext: 'menu', how: 'כל שיחה נכנסת', what: 'מכירה בטלפון: הזמנה חדשה, קיימת, שירות לקוחות', source: 'bookfair',
    keys: [['1', 'הזמנה חדשה'], ['2', 'הזמנה קיימת'], ['3', 'שירות לקוחות']] },
  { sys: 'yerid', ext: 'credits', how: 'שלוחה ישירה', what: 'זיכויים', keys: [] },
  { sys: 'distributors', ext: 'menu', how: 'כל שיחה נכנסת', what: 'מפיץ מזוהה: תפריט של 8 מקשים. לא מזוהה: הודעה מוקלטת למנהל', keys: [] },
  { sys: 'kvitel', ext: 'menu', how: 'כל שיחה נכנסת (קו נפרד)', what: 'קוויטלאך וחלוקת הש"ס. כל עוד חלוקת הש"ס סגורה, רק בודקים שומעים את מקש 2 — כל השאר נכנסים ישר לקוויטל',
    keys: [['1', 'שליחת קוויטל: שמות שמורים או הקלטה (מתומללת, ל"לבדיקה" בקוויטלאך)'], ['2', 'חלוקת הש"ס: ת"ז, רישום (שם, טלפון, עיר), בחירת מסכת ודפים']] },
  { sys: 'matchmakers', ext: 'menu', how: 'כל שיחה נכנסת (023766361)', what: 'קו היכל החתם סופר (מ-21.12): פתיחה בקול Herzl, קוויטל לציון הקדוש 1, חלוקת הש"ס 2. כל עוד חלוקת הש"ס סגורה, מי שאינו בודק ומקיש 2 שומע "תיפתח בקרוב" וחוזר לתפריט', keys: [] },
]

export const EXTS: ExtInfo[] = INFO.map((i) => ({
  ...i, name: SYSTEM_EXTS[i.sys].find((e) => e.ext === i.ext)?.label ?? i.ext,
}))

export const extId = (e: { sys: string; ext: string }) => `${e.sys}/${e.ext}`
export const findExt = (id: string) => EXTS.find((e) => extId(e) === id)

export type MapNode = { nm: string; tp?: string; k?: string; ext?: string; step?: boolean; kids?: MapNode[] }
export const MAP: Record<TelephonySystemId, { root: MapNode; direct: string[] }> = {
  main: {
    root: { nm: 'תפריט ראשי', tp: 'כל שיחה נכנסת', ext: 'main/menu', kids: [
      { k: '1', nm: 'חלוקות חגים', ext: 'main/holidays', kids: [
        { k: '1', nm: 'בחירת מוקד', tp: 'בשלב רישום: רישום', step: true }, { k: '2', nm: 'בדיקת זכאות', step: true },
        { k: '3', nm: 'המוקד שלי', tp: 'לא מוכרז עכשיו', step: true }, { k: '4', nm: 'הודעות כלליות', tp: 'לא מוכרז עכשיו', step: true },
        { k: '5', nm: 'שובר בפקס', tp: 'לא מוכרז עכשיו', step: true },
      ] },
      { k: '2', nm: 'יולדות', ext: 'main/maternity', kids: [
        { nm: 'זיהוי לפי הטלפון', step: true }, { k: '1', nm: 'חיבור כרטיס 16 ספרות', step: true },
        { k: '2', nm: 'שוברים במייל', step: true }, { k: '3', nm: 'שוברים בפקס', step: true },
      ] },
      { k: '9', nm: 'הודעה כללית', tp: 'ואז ניתוק', step: true },
    ] },
    direct: ['main/otp', 'main/kvitel'],
  },
  yerid: {
    root: { nm: 'תפריט מכירה', tp: 'כל שיחה נכנסת', ext: 'yerid/menu', kids: [
      { k: '1', nm: 'הזמנה חדשה', step: true }, { k: '2', nm: 'הזמנה קיימת', step: true }, { k: '3', nm: 'שירות לקוחות', step: true },
    ] },
    direct: ['yerid/credits'],
  },
  distributors: {
    root: { nm: 'תפריט מפיצים', tp: 'כל שיחה נכנסת', ext: 'distributors/menu', kids: [
      { nm: 'מפיץ מזוהה', tp: '8 מקשים', step: true },
      { nm: 'מספר לא מזוהה (או חסוי)', tp: 'הודעה מוקלטת למנהל', step: true },
    ] },
    direct: [],
  },
  kvitel: {
    root: { nm: 'קוויטלאך וחלוקת הש"ס', tp: 'כל שיחה נכנסת', ext: 'kvitel/menu', kids: [
      { k: '1', nm: 'שליחת קוויטל', tp: 'שמות שמורים או הקלטה', step: true },
      { k: '2', nm: 'חלוקת הש"ס', tp: 'רק כשפתוח, או לבודקים', kids: [
        { nm: 'תעודת זהות', tp: 'הקשה', step: true },
        { nm: 'נרשם חדש: שם, טלפון, עיר', tp: 'הקלטה, תמלול ואישור', step: true },
        { nm: 'מה קיבלתי על עצמי · הוספה · ביטול', tp: 'ביטול רק מהטלפון הרשום', step: true },
        { nm: 'סדר → מסכת → כולה או מדף עד דף → אישור', tp: 'רק דפים קיימים ופנויים', step: true },
      ] },
    ] },
    direct: [],
  },
  matchmakers: {
    root: { nm: 'היכל החתם סופר', tp: 'כל שיחה נכנסת', ext: 'matchmakers/menu', kids: [
      { k: '1', nm: 'שליחת קוויטל לציון הקדוש', tp: 'שמות שמורים או הקלטה', step: true },
      { k: '2', nm: 'חלוקת הש"ס', tp: 'רק כשפתוח, או לבודקים. אחרת "תיפתח בקרוב"', kids: [
        { nm: 'תעודת זהות', tp: 'הקשה', step: true },
        { nm: 'נרשם חדש: שם, טלפון, עיר', tp: 'הקלטה, תמלול ואישור', step: true },
        { nm: 'מה קיבלתי על עצמי · הוספה · ביטול', tp: 'ביטול רק מהטלפון הרשום', step: true },
        { nm: 'סדר → מסכת → כולה או מדף עד דף → אישור', tp: 'רק דפים קיימים ופנויים', step: true },
      ] },
    ] },
    direct: [],
  },
}
