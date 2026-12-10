import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchByIds } from '@/lib/fetchByIds'

// עדכון בקשות קוויטל לפי רשימת מזהים — בקבוצות קטנות (lib/fetchByIds, 30 בכל קבוצה).
//
// 🔴 10.12.2026: "ייצוא לקוויטל" (סגירת המנה) נכשל שלוש פעמים ב"הסימון 'נשלח לציון' נכשל".
// ביומן: 414 Request-URI Too Large מ-nginx. update().in('id', ids) שם את כל המזהים בכתובת,
// ומנה של מאות בקשות (36 תווים למזהה) עוברת את גבול הכתובת של השער באמזון.
// אותו דבר ב-PATCH של כפתור "סימון כנשלח לציון" ובחלון "הדפסת החדשים".
//
// match: תנאים נוספים לכל קבוצה (למשל רק מה שעדיין status=pending).
// מחזיר את המזהים שעודכנו בפועל, והשגיאה הראשונה אם קבוצה כלשהי נכשלה —
// כך שהקורא יודע בדיוק מה כבר השתנה ויכול להחזיר אותו.
export async function updateKvitelRequests(
  db: SupabaseClient,
  ids: string[],
  patch: Record<string, unknown>,
  match: Record<string, string> = {},
): Promise<{ ids: string[]; error: string | null }> {
  const { rows, error } = await fetchByIds<{ id: string }>(ids, chunk => {
    let q = db.from('kvitel_requests').update(patch).in('id', chunk)
    for (const [col, val] of Object.entries(match)) q = q.eq(col, val)
    return q.select('id')
  })
  return { ids: rows.map(r => r.id), error }
}
