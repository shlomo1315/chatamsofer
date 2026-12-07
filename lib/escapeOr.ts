/**
 * ב-.or() של PostgREST פסיק/סוגריים הם תוחמים — מנטרלים אותם מקלט המשתמש,
 * אחרת מילת חיפוש כמו "x,id.neq.0" מוסיפה תנאי משלה למסנן (הזרקת מסנן).
 */
export function escapeOr(v: string): string {
  return v.replace(/[,()]/g, ' ')
}
