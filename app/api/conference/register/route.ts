import { randomUUID } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { rateLimit, clientIp } from '@/lib/rateLimit'
import { JSON_HEADERS } from '@/lib/matchmaker/session'
import { CLOSED_TEXT, conferenceWeb, webRegistrationRow, webRegistrationSchema } from '@/lib/matchmaker/conferenceWeb'

export const dynamic = 'force-dynamic'

const TABLE = 'matchmaker_conference_registrations'
const ALREADY = 'המספר הזה כבר רשום לכינוס.'
const FAIL = 'תקלה זמנית בשרת. נסו שוב בעוד רגע.'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { ...JSON_HEADERS, ...headers } })

// רישום לכינוס מהאתר. אותה טבלה ואותו כלל כמו בטלפון: נייד אחד = נרשם אחד
// (אילוץ ייחודיות על phone במסד חוסם כפילות גם בשתי שליחות במקביל, מהאתר או מהטלפון).
export async function POST(request: NextRequest) {
  try {
    return await register(request)
  } catch (e) {
    console.error('[conference/register] חריגה:', e instanceof Error ? e.message : String(e))
    return json({ error: FAIL }, 500)
  }
}

async function register(request: NextRequest) {
  // שליחה מדף שנפתח לפני הסגירה: לא נשמרת
  if (conferenceWeb.closed) return json({ error: CLOSED_TEXT, closed: true }, 410)
  let body: Record<string, unknown>
  try { body = await request.json() } catch { return json({ error: 'בקשה לא תקינה' }, 400) }
  if (!body || typeof body !== 'object') return json({ error: 'בקשה לא תקינה' }, 400)
  // מלכודת בוטים שקטה: שדה מוסתר שאדם אינו ממלא. מדמים הצלחה.
  if (typeof body.website === 'string' && body.website) return json({ ok: true })

  if (!rateLimit(`mm-conf-web:${clientIp(request)}`, 10, 60 * 60_000)) {
    return json({ error: 'יותר מדי ניסיונות. נסו שוב מאוחר יותר.' }, 429, { 'Retry-After': '3600' })
  }
  const parsed = webRegistrationSchema.safeParse(body)
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'פרטים לא תקינים' }, 400)

  const db = getServiceClient()
  if (!db) { console.error('[conference/register] אין חיבור למסד'); return json({ error: FAIL }, 500) }

  const { data: existing, error: lookupErr } = await db.from(TABLE).select('id').eq('phone', parsed.data.phone).maybeSingle()
  if (lookupErr) { console.error('[conference/register] בדיקת כפילות נכשלה:', lookupErr.message); return json({ error: FAIL }, 500) }
  if (existing) return json({ error: ALREADY, already: true }, 409)

  const { error } = await db.from(TABLE).insert(webRegistrationRow(parsed.data, randomUUID()))
  // 23505 = רישום מקביל (בטלפון או באתר) עם אותו נייד הקדים
  if (error?.code === '23505') return json({ error: ALREADY, already: true }, 409)
  if (error) { console.error('[conference/register] השמירה נכשלה:', error.code, error.message); return json({ error: FAIL }, 500) }
  return json({ ok: true })
}
