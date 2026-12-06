import type { SupabaseClient } from '@supabase/supabase-js'
import { AWAITING_FIX_COLS, isAwaitingFix, type AwaitingFixRow } from '@/lib/awaitingFix'

export { AWAITING_FIX_MESSAGE, AWAITING_FIX_LABEL, isAwaitingFix } from '@/lib/awaitingFix'

/**
 * האם המשפחה "ממתינה לתיקון" (lib/awaitingFix). שגיאת שליפה ⇒ false:
 * החסימה היא שכבה נוספת מעל השערים הקיימים, ותקלה זמנית לא תחסום את כולם.
 */
export async function awaitingFixById(db: SupabaseClient, beneficiaryId: string | null | undefined): Promise<boolean> {
  if (!beneficiaryId) return false
  try {
    const { data, error } = await db.from('beneficiaries').select(AWAITING_FIX_COLS).eq('id', beneficiaryId).maybeSingle()
    if (error) { console.error('[awaiting-fix] שליפה נכשלה:', error.message); return false }
    return isAwaitingFix(data as AwaitingFixRow | null)
  } catch (e) {
    console.error('[awaiting-fix] שליפה נכשלה:', e instanceof Error ? e.message : e)
    return false
  }
}
