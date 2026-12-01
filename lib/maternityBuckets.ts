// הקבוצות (הלשוניות) של רשימת היולדות — הגדרה אחת שמשרתת את הרשימה *וגם* את
// ניווט "הבאה/הקודמת" בכרטסת.
//
// 🔴 למה משותף: הלשוניות חיו בתוך MaternityTable, וניווט הבאה/קודמת בכרטסת
// רץ על *כל* הטבלה לפי created_at בלי קשר ללשונית. מי שנכנס מ"ממתין לאישור"
// ולחץ "הבאה" נחת על יולדת מאושרת, ואיבד את הרצף שבו עבד.
//
// ⚠️ "ממתין לתיקונים" אינו סטטוס במסד. הוא נגזר: תיק שעדיין ממתין לאישור,
// ושנשלחה עליו בקשת תיקון שטרם חזרה. אין לו עמודה משלו, ולכן כל מי שמציג
// אותו חייב לחשב אותו מאותם שדות — אחרת הרשימה והניווט חלוקים ביניהם.
import { isNamePending, type AidNameFields } from './babyNames'
import { isAwaitingReply, isReturnedFromInquiry } from './maternityInquiryState'

export type MaternityBucket = 'all' | 'pending' | 'pending_fixes' | 'active' | 'cancelled' | 'deep_review' | 'awaiting_reply'

const BUCKETS: MaternityBucket[] = ['all', 'pending', 'pending_fixes', 'active', 'cancelled', 'deep_review', 'awaiting_reply']

export const BUCKET_LABEL: Record<MaternityBucket, string> = {
  all: 'הכל',
  pending: 'ממתין לאישור',
  pending_fixes: 'ממתין לתיקונים',
  deep_review: 'ממתין לאישור מנהל',
  active: 'מאושר',
  cancelled: 'לא מאושר',
  awaiting_reply: 'ממתין לתשובת היולדת',
}

export function isBucket(v: unknown): v is MaternityBucket {
  return typeof v === 'string' && (BUCKETS as string[]).includes(v)
}

export interface BucketAid extends AidNameFields {
  status?: string | null
  /**
   * כיוון ההודעה האחרונה בשרשור הבירור.
   * 'staff' = נשלח בירור וממתינים לה · 'applicant' = היא השיבה.
   * ⚠️ אינו עמודה במסד — נגזר מ-maternity_messages ומוצמד לשורה בשליפה.
   */
  inquiryLastDirection?: string | null
  /** ⚠️ join של Supabase מחזיר לפעמים מערך — שני הצדדים נתמכים. */
  beneficiary?: { eligibility_status?: string | null } | { eligibility_status?: string | null }[] | null
}

const eligibility = (a: BucketAid): string => {
  const b = a.beneficiary
  const one = Array.isArray(b) ? b[0] : b
  return String(one?.eligibility_status ?? '')
}

/**
 * תיק שממתין לתיקון מצד היולדת.
 *
 * שני מקורות, ושניהם נשלחים מהכרטסת:
 *  • תיקון שם — send-name-fix מרים baby_name_pending, והדגל נכבה מאליו כשהשם
 *    נקלט (lib/babyNames).
 *  • השלמת מסמכים — docs-fix מעביר את המשפחה ל-docs_pending, והיא עוברת
 *    ל-docs_returned כשהמסמכים חוזרים (lib/docsReturnCheck).
 *
 * 🔴 המקור השני נוסף כאן. קודם רק תיקון שם נספר, ולכן תיק שנשלחה עליו בקשת
 * מסמכים המשיך לשבת ב"ממתין לאישור" — המזכירות ראתה אותו כדורש טיפול בזמן
 * שהכדור היה אצל היולדת, וחיפשה שוב ושוב מה חסר בו.
 *
 * ⚠️ רק תיק שעדיין 'pending'. תיק שאושר או בוטל — הטיפול בו נגמר, ואם ייספר
 * גם כאן סכום הלשוניות יעלה על סך הכול.
 */
export function awaitingFixes(a: BucketAid): boolean {
  if ((a.status ?? '') !== 'pending') return false
  return isNamePending(a) || eligibility(a) === 'docs_pending'
}

/**
 * 🔴 נשלח בירור והיולדת טרם ענתה — הכדור אצלה, והתיק יורד מהרשימה.
 *
 * בלי זה התיק תפס מקום ב"ממתין לאישור" בזמן שאין מה לעשות איתו:
 * המזכירות ראתה אותו כמשימה פתוחה וחיפשה שוב ושוב מה חסר בו — בדיוק
 * התקלה שהייתה ב"ממתין לתיקונים" לפני שהופרד.
 *
 * ⚠️ חל גם על 'ממתין לאישור מנהל'. גם שם הכדור אצל היולדת, ולמנהל אין
 * מה להכריע עד שתענה.
 */
export function awaitingInquiryReply(a: BucketAid): boolean {
  const s = a.status ?? ''
  if (s !== 'pending' && s !== 'deep_review') return false
  return isAwaitingReply({ lastDirection: a.inquiryLastDirection })
}

/**
 * היולדת השיבה — התיק חוזר לרשימה ומקבל תווית מהבהבת "חזר מבירור".
 * ⚠️ תווית בלבד; אינו קבוצה נפרדת. התיק נשאר בלשונית שבה היה, שאם לא כן
 * המזכירה שסיננה "ממתין לאישור" הייתה מפספסת בדיוק את מי שכבר ענתה.
 */
export function returnedFromInquiry(a: BucketAid): boolean {
  const s = a.status ?? ''
  if (s !== 'pending' && s !== 'deep_review') return false
  return isReturnedFromInquiry({ lastDirection: a.inquiryLastDirection })
}

export function matchesBucket(a: BucketAid, bucket: MaternityBucket): boolean {
  if (bucket === 'all') return true
  // ⚠️ ממתין לתשובת היולדת — קבוצה משלו, ויורד מכל הקבוצות הפעילות האחרות
  // (לרבות pending_fixes), כך שסכום הכרטיסים תואם ל"הכל".
  if (bucket === 'awaiting_reply') return awaitingInquiryReply(a)
  if (awaitingInquiryReply(a)) return false
  if (bucket === 'pending_fixes') return awaitingFixes(a)
  // "ממתין לאישור" אינו כולל את מי שממתין לתיקון — הם לשונית נפרדת, אחרת
  // אותו תיק נספר פעמיים.
  if (bucket === 'pending') return a.status === 'pending' && !awaitingFixes(a)
  return a.status === bucket
}

export interface AdjacentRow extends BucketAid {
  id: string
  created_at?: string | null
}

/** סדר הרשימה הראשית: created_at יורד, חדש→ישן. שובר שוויון ב-id ליציבות. */
const before = (a: { created_at?: string | null; id: string }, b: { created_at?: string | null; id: string }) => {
  const ta = String(a.created_at ?? ''), tb = String(b.created_at ?? '')
  return ta === tb ? a.id < b.id : ta > tb
}

/**
 * השכנים של התיק הנוכחי *בתוך הקבוצה*, לפי סדר הרשימה.
 * "הבאה" = הישנה יותר (למטה ברשימה), "הקודמת" = החדשה יותר.
 *
 * ⚠️ נמדד מול מיקומו של התיק הנוכחי בזמן, ולא מול מקומו ברשימה המסוננת —
 * כי הוא עצמו כבר עשוי לא להיות בקבוצה. זה בדיוק המצב הרגיל: פותחים תיק
 * מ"ממתין לאישור", מאשרים אותו, ואז לוחצים "הבאה". אילו חיפשנו את מקומו
 * ברשימה המסוננת, הרצף היה נקטע בדיוק ברגע שבו טיפלנו בתיק.
 */
export function adjacentInBucket(
  rows: AdjacentRow[], current: { id: string; created_at?: string | null }, bucket: MaternityBucket,
): { prevId: string | null; nextId: string | null } {
  let prev: AdjacentRow | null = null   // החדשה ביותר מבין הישנות-מ... כלומר הקרובה מלמעלה
  let next: AdjacentRow | null = null
  for (const r of rows) {
    if (r.id === current.id || !matchesBucket(r, bucket)) continue
    if (before(r, current)) {
      // r חדשה יותר מהנוכחית → מועמדת ל"הקודמת". רוצים את הקרובה ביותר, כלומר הישנה שבהן.
      if (!prev || before(prev, r)) prev = r
    } else {
      // r ישנה יותר → מועמדת ל"הבאה". רוצים את הקרובה ביותר, כלומר החדשה שבהן.
      if (!next || before(r, next)) next = r
    }
  }
  return { prevId: prev?.id ?? null, nextId: next?.id ?? null }
}

/**
 * הקפיצה האוטומטית לתיק הבא אחרי אישור (/api/admin/next-pending).
 * rows ממוינים מהוותיק לחדש; מוחזר הראשון שיש מה להכריע בו.
 *
 * 🔴 משתמש באותו סינון כמו הלשוניות: תיק 'pending' שממתין לתיקונים (שם / מסמכים)
 * או לתשובה לבירור אינו "הבא בתור". קודם דילגה הקפיצה רק על בירור, ולכן תיק
 * שהוחזר להשלמת מסמכים — הוותיק בתור — קפץ שוב ושוב אחרי כל אישור.
 * תיק 'deep_review' נבחר כמו קודם, ורק בירור פתוח מדלג עליו.
 */
export function pickNextPending<T extends BucketAid & { id: string }>(rows: T[]): string | null {
  const row = rows.find(a => !awaitingInquiryReply(a) && !awaitingFixes(a))
  return row ? row.id : null
}

/**
 * 🔴 E: הקפיצה אחרי אישור — לתיק *שמתחת* לנוכחי, בסדר הרשימה (חדש→ישן).
 *
 * pickNextPending בחר את הוותיק ביותר בתור, בעוד שהרשימה וכפתור "ללידה הבאה"
 * ממוינים מהחדש לישן. כך כל אישור הקפיץ את המזכירות לתחתית הרשימה ("קופץ לי
 * הראשון למטה") במקום לתיק הבא. בסוף הרשימה חוזרים לראשה, כמו לולאת עבודה.
 */
export function pickNextPendingAfter<T extends BucketAid & { id: string; created_at?: string | null }>(
  rows: T[], current: { id: string; created_at?: string | null },
): string | null {
  let below: T | null = null
  let top: T | null = null
  for (const a of rows) {
    if (a.id === current.id || awaitingInquiryReply(a) || awaitingFixes(a)) continue
    if (!top || before(a, top)) top = a
    if (before(current, a) && (!below || before(a, below))) below = a
  }
  return (below ?? top)?.id ?? null
}

/**
 * הלשונית שבה המנהל עובד: ?st= אם הוא לשונית עבודה, ואחרת לפי סטטוס התיק
 * ("ממתין לאישור מנהל" או "ממתין לאישור"). משמשת להודעת סוף הרשימה.
 */
export function workingBucket(st: string | null, status: string | null | undefined): MaternityBucket {
  if (isBucket(st) && st !== 'all') return st
  return status === 'deep_review' ? 'deep_review' : 'pending'
}

/** ההודעה כשנגמרו התיקים בלשונית אחרי אישור או דחייה, ולפני המעבר ל"הכל". */
export function endOfBucketMessage(bucket: MaternityBucket): string {
  return `שימו לב: אין יותר לידות בסטטוס ${BUCKET_LABEL[bucket]}. הינך מועבר לכל הלידות.`
}
