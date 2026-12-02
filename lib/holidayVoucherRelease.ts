import type { SupabaseClient } from '@supabase/supabase-js'

// ─────────────────────────────────────────────────────────────────────────────
// מתי השובר נחשף באזור האישי.
//
// 🔴 רק אחרי שהמנהל לחץ "שליחת השוברים לכולם במייל" (שליחה אמיתית, לא בדיקה,
// ולא שליחה לשורה בודדת). עד אז אף משפחה לא רואה שובר.
// הסימון נשמר ב-app_settings, לכל חלוקה בנפרד.
//
// "הודפס" נשמר לכל משפחה בנפרד: מי שהדפיסה לא רואה שוב את החלונית הקופצת.
// ─────────────────────────────────────────────────────────────────────────────

export const releasedKey = (distributionId: string) => `holiday_voucher_released:${distributionId}`
export const printedKey = (distributionId: string, beneficiaryId: string) =>
  `holiday_voucher_printed:${distributionId}:${beneficiaryId}`

export async function isVoucherReleased(db: SupabaseClient, distributionId: string): Promise<boolean> {
  const { data } = await db.from('app_settings').select('value').eq('key', releasedKey(distributionId)).maybeSingle()
  return !!data
}

export async function markVoucherReleased(db: SupabaseClient, distributionId: string): Promise<void> {
  const now = new Date().toISOString()
  // ⚠️ insert בלבד: שחרור חוזר לא דורס את שעת השחרור הראשונה.
  await db.from('app_settings').insert({ key: releasedKey(distributionId), value: now, updated_at: now })
}

export async function isVoucherPrinted(db: SupabaseClient, distributionId: string, beneficiaryId: string): Promise<boolean> {
  const { data } = await db.from('app_settings').select('value').eq('key', printedKey(distributionId, beneficiaryId)).maybeSingle()
  return !!data
}

export async function markVoucherPrinted(db: SupabaseClient, distributionId: string, beneficiaryId: string): Promise<void> {
  const now = new Date().toISOString()
  await db.from('app_settings').insert({ key: printedKey(distributionId, beneficiaryId), value: now, updated_at: now })
}
