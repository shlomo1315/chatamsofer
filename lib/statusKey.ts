import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

// מפתח לדוח המספרים של קליטת הקוויטלך (/api/status/kvitel-mail). פותח את הדוח הזה בלבד.
// במסד נשמר רק ה-hash, והמפתח עצמו מוצג פעם אחת ביצירה. יצירה חדשה מבטלת את הקודם.
// ⚠️ שם המפתח מכיל hash, ולכן is_secret_setting חוסם אותו מקריאה של אנשי צוות.

export const STATUS_KEY_SETTING = 'kvitel_status_key_hash'
export const STATUS_KEY_HEADER = 'x-status-key'

export const hashStatusKey = (key: string) => createHash('sha256').update(key).digest('hex')

export async function createStatusKey(db: SupabaseClient): Promise<string | null> {
  const key = `ks_${randomBytes(32).toString('base64url')}`
  const { error } = await db.from('app_settings').upsert(
    { key: STATUS_KEY_SETTING, value: hashStatusKey(key), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) { console.error('[status-key] save failed:', error.message); return null }
  return key
}

export async function revokeStatusKey(db: SupabaseClient): Promise<boolean> {
  const { error } = await db.from('app_settings').delete().eq('key', STATUS_KEY_SETTING)
  if (error) console.error('[status-key] revoke failed:', error.message)
  return !error
}

/** נכשל-סגור: בלי מפתח שמור, או בכשל מסד, אין כניסה. */
export async function verifyStatusKey(db: SupabaseClient, request: Request): Promise<boolean> {
  const given = request.headers.get(STATUS_KEY_HEADER)?.trim()
  if (!given) return false
  const { data, error } = await db.from('app_settings').select('value').eq('key', STATUS_KEY_SETTING).maybeSingle()
  const saved = String(data?.value ?? '')
  if (error || !/^[0-9a-f]{64}$/.test(saved)) return false
  return timingSafeEqual(Buffer.from(hashStatusKey(given), 'hex'), Buffer.from(saved, 'hex'))
}
