// ─────────────────────────────────────────────────────────────────────────────
// סטטוס הרשומה המאוחדת אחרי מיזוג ידני מ"עץ הדורות" (החלטת שלמה, 03.12):
//   • אחת הרשומות מאושרת  → המאוחד מאושר
//   • אף אחת לא מאושרת      → ממתין
//   • כולן נדחו             → נשאר נדחה
//
// ⚠️ זה כלל מפורש (statusRule: 'any-verified') שנשלח רק מהמסך החדש. ברירת המחדל
// של המיזוג בשאר המסכים לא משתנה: שורד נדחה נשאר נדחה.
// מודול טהור — משמש גם את המסך (תצוגה מקדימה) וגם את השרת (lib/lineageMerge).
// ─────────────────────────────────────────────────────────────────────────────

export type MergeStatusRule = 'any-verified'

export function mergedStatus(statuses: (string | null | undefined)[]): 'verified' | 'pending' | 'rejected' {
  if (statuses.some(s => s === 'verified')) return 'verified'
  if (statuses.length > 0 && statuses.every(s => s === 'rejected')) return 'rejected'
  return 'pending'
}
