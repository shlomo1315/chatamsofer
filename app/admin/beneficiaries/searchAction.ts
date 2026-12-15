'use server'

import { requirePermission } from '@/lib/apiAuth'
import { readListParams } from '@/lib/listParams'
import { getBeneficiaries, SORT_COLUMNS, type ListResult } from '@/lib/beneficiariesList'

/**
 * 🔴 חיפוש חי בטבלת הצאצאים — בלי ניווט.
 *
 * קודם כל עצירה בהקלדה עשתה router.push לכתובת חדשה: כל הדף נטען מחדש
 * מהשרת, ותשובה ישנה ("שמר") שחזרה אחרי שכבר הוקלד "שמרל" דרסה את התיבה —
 * אותיות נבלעו ("שמרר"). עכשיו התיבה בשליטה מקומית בלבד, והתוצאות מגיעות
 * מכאן. הכתובת מתעדכנת בשקט רק ביציאה מהתיבה (ראו useListParams).
 *
 * ⚠️ אותן הרשאות כמו הדפים עצמם: 'beneficiaries' לרשימה הראשית,
 * 'special_approvals' לדף החריגים. חשבון "מייל בלבד" נחסם כמו ב-API.
 * ⚠️ אותו readListParams כמו בדפים — כולל ה-allowlist של העמודות (רק
 * ברשימה הראשית, כמו ב-page.tsx שלה), אחרת התוצאה הייתה שונה ממה שהדף מציג.
 */
export async function searchBeneficiariesAction(query: string, special: boolean): Promise<ListResult | null> {
  const staff = await requirePermission(special ? 'special_approvals' : 'beneficiaries', 'view')
  if (!staff || (staff.mailOnly && staff.role !== 'admin')) return null
  const sp = new URLSearchParams(String(query ?? ''))
  const p = readListParams(sp, special ? undefined : { sortCols: SORT_COLUMNS })
  return getBeneficiaries(p, special, { skipOptions: true })
}
