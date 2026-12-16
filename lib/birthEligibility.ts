// 🔴 16.12 — בקשת לידה מהפורטל: נשואים בלבד.
//
// משפחה שאינה במצב "נשואים" (גרושה, אלמנה וכו') אינה יכולה להגיש בעצמה, ומקבלת
// הפניה למחלקת היולדות במייל. המנהל והמזכירות פותחים לה לידה במסך הניהול
// (/admin/maternity/new), שם אין הגבלת מצב משפחתי — זה קורה לפעמים.
//
// ⚠️ נבדק גם בשרת (api/portal/birth-request) ולא רק בפורטל: בקשה שנשלחת
// ישירות ל-API עוקפת כל בדיקה שנעשית בדפדפן בלבד.
// ⚠️ קובץ עצמאי בלי imports: נטען גם בפורטל שבדפדפן.

export const BIRTH_MARRIED_STATUS = 'נשואים'

export const BIRTH_NOT_MARRIED_MESSAGE =
  'אין אפשרות להגיש בקשת לידה. יש לפנות למחלקת היולדות במייל y@chasamsofer.info עם כל הפרטים.'

export function canSubmitBirthFromPortal(maritalStatus: string | null | undefined): boolean {
  return String(maritalStatus ?? '').trim() === BIRTH_MARRIED_STATUS
}
