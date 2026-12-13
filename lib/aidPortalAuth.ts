import bcrypt from 'bcryptjs'
import { createClient } from '@supabase/supabase-js'
import { createHmac } from 'crypto'
import { issueSession, verifySession, revokeSessionByToken } from './portalSessions'

// ─────────────────────────────────────────────────────────────────────────────
// קישור צפייה בבקשות הסיוע (/shared/aid) — סיסמה אחת, קריאה בלבד.
//
// אותו דפוס בדיוק כמו lib/distributionsPortalAuth: סיסמה ב-app_settings,
// עוגייה נפרדת, וסשן לכל כניסה (portal_sessions, portal='aid') שקשור לטביעת
// הסיסמה — החלפת סיסמה פוסלת את כל הכניסות. מבודד מהלוואות ומחלוקות.
// ─────────────────────────────────────────────────────────────────────────────

export const AID_PORTAL_COOKIE = 'aid_portal_token'
const PW_KEY = 'aid_portal_password'
const TOKEN_DAYS_VALID = 30

function secret() {
  return process.env.AID_PORTAL_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
}

function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Supabase not configured')
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}

async function storedHash(): Promise<string | null> {
  const { data } = await adminClient().from('app_settings').select('value').eq('key', PW_KEY).maybeSingle()
  return data?.value || null
}

export async function hasAidPortalPassword(): Promise<boolean> {
  return !!(await storedHash())
}

export async function setAidPortalPassword(plaintext: string): Promise<void> {
  const hash = await bcrypt.hash(plaintext, 12)
  await adminClient().from('app_settings').upsert(
    { key: PW_KEY, value: hash, updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  )
}

async function fingerprint(): Promise<string> {
  const hash = await storedHash()
  if (!hash) return 'none'
  return createHmac('sha256', secret()).update(`aidpw:${hash}`).digest('hex').slice(0, 16)
}

export async function verifyAidPortalPassword(plaintext: string): Promise<boolean> {
  const hash = await storedHash()
  if (!hash) return false
  return bcrypt.compare(plaintext, hash)
}

export async function issueAidPortalToken(meta?: { userAgent?: string | null; ip?: string | null }): Promise<string> {
  const { token } = await issueSession('aid', await fingerprint(), secret(), TOKEN_DAYS_VALID, meta)
  return token
}

export async function verifyAidPortalToken(token: string | undefined): Promise<boolean> {
  if (!token || !token.includes('.')) return false
  return verifySession('aid', token, await fingerprint(), secret())
}

export async function revokeAidPortalToken(token: string | undefined): Promise<void> {
  if (!token) return
  await revokeSessionByToken('aid', token)
}
