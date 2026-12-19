// חלוקת הש"ס בנדרים — סשן כניסה (גרסה 2, החלטת שלמה 18.12: בלי קוד אימות).
// כניסה = ת"ז + הטלפון הרשום. התאמה מחזירה session חתום (HMAC), תקף 30 דקות וקשור ללומד ולת"ז.
// בלי טבלה: הכל בתוך הטוקן והחתימה. טוקן שזויף או שפג — נדחה.
import { createHmac, timingSafeEqual } from 'crypto'

export const SESSION_MINUTES = 30

interface Payload { l: string; i: string; e: number }

function secret(): string {
  return process.env.SHAS_NEDARIM_SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
}

const b64 = (buf: Buffer) => buf.toString('base64url')
const sign = (body: string, key: string) => b64(createHmac('sha256', key).update(`shas-nedarim:${body}`).digest())

/** טוקן חדש ללומד. null כשאין סוד בשרת (לא מנפיקים טוקן לא חתום). */
export function issueShasSession(learnerId: string, idNumber: string, now = Date.now()): { token: string; expiresAt: string } | null {
  const key = secret()
  if (!key) return null
  const e = now + SESSION_MINUTES * 60_000
  const body = b64(Buffer.from(JSON.stringify({ l: learnerId, i: idNumber, e } satisfies Payload)))
  return { token: `${body}.${sign(body, key)}`, expiresAt: new Date(e).toISOString() }
}

export type SessionCheck = { ok: true; learnerId: string; idNumber: string } | { ok: false; reason: 'missing' | 'invalid' | 'expired' }

export function verifyShasSession(raw: unknown, now = Date.now()): SessionCheck {
  const token = String(raw ?? '').trim()
  if (!token) return { ok: false, reason: 'missing' }
  const key = secret()
  const [body, sig, extra] = token.split('.')
  if (!key || !body || !sig || extra !== undefined || token.length > 600) return { ok: false, reason: 'invalid' }
  const want = Buffer.from(sign(body, key))
  const got = Buffer.from(sig)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, reason: 'invalid' }
  let p: Payload
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload } catch { return { ok: false, reason: 'invalid' } }
  if (typeof p?.l !== 'string' || typeof p?.i !== 'string' || typeof p?.e !== 'number') return { ok: false, reason: 'invalid' }
  if (p.e <= now) return { ok: false, reason: 'expired' }
  return { ok: true, learnerId: p.l, idNumber: p.i }
}

/** רמז לטלפון הרשום: 0501234567 → "05X-XXX-4567". */
export function maskPhone(phone: string | null | undefined): string | null {
  const d = String(phone ?? '').replace(/\D/g, '')
  if (d.length < 9) return null
  return `${d.slice(0, 2)}X-XXX-${d.slice(-4)}`
}
