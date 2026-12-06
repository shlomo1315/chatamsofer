// ─────────────────────────────────────────────────────────────────────────────
// "ממתין לתיקון" — שלמה, 06.12.2026:
//   "ברגע שאני שולח בירור למשפחה בצאצאים, עד שהוא לא מגיב בחזרה ומתקן את מה
//    שביקשנו — סטטוס ממתין לתיקון, וכל עוד לא תיקן הוא לא יכול להגיש כלום
//    במערכת. וכשהוא מתחבר או מתקשר — להגיד לו שנשלחה אליו בקשה לבירור."
//
// מצב נגזר (לא ערך חדש ב-eligibility_status), כדי שלא יישבר אף מסנן קיים:
//   • docs_pending — נשלחה בקשת השלמת מסמכים / תיקון דורות, והמשפחה טרם החזירה.
//     (כשהיא מחזירה — docs_returned, והחסימה יורדת.)
//   • deep_review + נשלח קישור לבירור סדר הדורות (lineage_link_sent_at),
//     והמשפחה לא השיבה דרכו מאז (lineage_inquiry_returned_at).
// מי שתיקן ותואם עובר ל-pending ולכן משתחרר מעצמו; מנהל שאישר ⇒ approved ⇒ משוחרר.
//
// 🔴 נתיבי התיקון עצמם (fix-lineage, lineage-review, upload-docs, docs-complete,
// עדכון פרטים) נשארים פתוחים — אחרת אין לו דרך לתקן.
// 🔴 בלי תלות בקוד שרת: נטען גם בדפדפן.
// ─────────────────────────────────────────────────────────────────────────────

export const AWAITING_FIX_LABEL = 'ממתין לתיקון'

/** העמודות שצריך לשלוף מ-beneficiaries כדי להכריע. */
export const AWAITING_FIX_COLS = 'eligibility_status, lineage_link_sent_at, lineage_inquiry_returned_at'

export interface AwaitingFixRow {
  eligibility_status?: string | null
  lineage_link_sent_at?: string | null
  lineage_inquiry_returned_at?: string | null
}

export function isAwaitingFix(row: AwaitingFixRow | null | undefined): boolean {
  if (!row) return false
  if (row.eligibility_status === 'docs_pending') return true
  if (row.eligibility_status !== 'deep_review') return false
  const sent = row.lineage_link_sent_at ? Date.parse(row.lineage_link_sent_at) : NaN
  if (!Number.isFinite(sent)) return false
  const back = row.lineage_inquiry_returned_at ? Date.parse(row.lineage_inquiry_returned_at) : NaN
  // תשובה שקדמה לבירור האחרון אינה תשובה לבירור הזה.
  return !(Number.isFinite(back) && back >= sent)
}

/** הנוסח למשפחה — באתר, במייל-תשובה ובהודעות שגיאה של הגשת בקשה. */
export const AWAITING_FIX_MESSAGE =
  'נשלחה אליכם בקשה לבירור מהמשרד. כל עוד לא טיפלתם בה, לא ניתן להגיש בקשות במערכת. ' +
  'נא לטפל בבירור דרך הקישור שנשלח אליכם במייל או באזור האישי, או לפנות למשרד.'
