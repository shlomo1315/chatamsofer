// עזר משותף לנקודות הקצה של חלוקת הש"ס בנדרים פלוס (app/api/nedarim-form/shas/*).
// נדרים בונים את הטופס (צד לקוח) — אנחנו צד השרת. מפרט: docs/shas-nedarim-api.md.
//
// ⚠️ ציבורי: הגבלת קצב, סוד משותף אופציונלי (SHAS_NEDARIM_TOKEN → ?token=), ניקוי ואימות בשרת.
// 🔴 לא לציבור עד שמוכן: כל עוד חלוקת הש"ס סגורה במסך הניהול, רק ת"ז שברשימת הבודקים
// יכולה לבדוק / להירשם / לקבל דפים (המאגר עצמו פתוח — אין בו מידע אישי).
import { type NextRequest, type NextResponse } from 'next/server'
import { jsonCors } from '@/lib/cors'
import { rateLimit, clientIpOrNull } from '@/lib/rateLimit'
import { safeEqual } from '@/lib/svix'
import { tractateByKey } from './catalog'
import { cleanIdNumber, commitmentLabel, getShasSettings, isAllowed, type ShasCommitment, type ShasSettings } from './data'

export type ApiCode =
  | 'unauthorized' | 'rate_limited' | 'bad_request' | 'invalid_id' | 'closed' | 'not_registered'
  | 'invalid_range' | 'taken' | 'phone_mismatch' | 'not_found' | 'server_error'

export async function readBody(request: NextRequest): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = Object.fromEntries(request.nextUrl.searchParams)
  if (request.method !== 'POST') return out
  const type = request.headers.get('content-type') ?? ''
  try {
    if (type.includes('json')) Object.assign(out, await request.json())
    else Object.assign(out, Object.fromEntries((await request.formData()).entries()))
  } catch { /* גוף ריק או שבור — נשארים עם ה-query */ }
  return out
}

export const fail = (origin: string | null, status: number, code: ApiCode, error: string, extra: Record<string, unknown> = {}): NextResponse =>
  jsonCors({ ok: false, code, error, ...extra }, { status }, origin)

export const ok = (origin: string | null, body: Record<string, unknown>, status = 200): NextResponse =>
  jsonCors({ ok: true, ...body }, { status }, origin)

/**
 * בדיקות הכניסה לכל נקודת קצה: קצב, סוד. מחזיר את הגוף, או תשובת שגיאה מוכנה.
 * limit — כמה פניות לכל IP ב-10 דקות.
 */
export async function guard(request: NextRequest, name: string, limit: number):
  Promise<{ body: Record<string, unknown>; origin: string | null } | { res: NextResponse }> {
  const origin = request.headers.get('origin')
  const ip = clientIpOrNull(request) ?? 'unknown'
  if (!rateLimit(`shas-nedarim:${name}:${ip}`, limit, 10 * 60_000)) {
    return { res: fail(origin, 429, 'rate_limited', 'נשלחו יותר מדי בקשות. נסו שוב בעוד כמה דקות.') }
  }
  const body = await readBody(request)
  const secret = process.env.SHAS_NEDARIM_TOKEN
  if (secret && !safeEqual(String(body.token ?? ''), secret)) return { res: fail(origin, 401, 'unauthorized', 'אין הרשאה') }
  delete body.token
  return { body, origin }
}

export const CLOSED_MESSAGE = 'ההרשמה לחלוקת הש"ס טרם נפתחה'

/** ת"ז תקינה ומורשית (פתוח לציבור, או בודק). */
export async function idGate(db: Parameters<typeof getShasSettings>[0], raw: unknown, origin: string | null):
  Promise<{ id: string; settings: ShasSettings } | { res: NextResponse }> {
  const id = cleanIdNumber(raw)
  if (!id) return { res: fail(origin, 400, 'invalid_id', 'מספר תעודת זהות לא תקין') }
  const settings = await getShasSettings(db)
  if (!isAllowed(settings, { idNumber: id })) return { res: fail(origin, 403, 'closed', CLOSED_MESSAGE) }
  return { id, settings }
}

/** התחייבות בפורמט של ה-API (camelCase, עם שמות בעברית). */
export function commitmentDto(c: Pick<ShasCommitment, 'id' | 'tractate' | 'from_daf' | 'to_daf'>) {
  const tr = tractateByKey(c.tractate)
  return {
    id: c.id,
    tractate: c.tractate,
    tractateName: tr?.name ?? c.tractate,
    fromDaf: c.from_daf,
    toDaf: c.to_daf,
    wholeTractate: !!tr && c.from_daf === tr.firstDaf && c.to_daf === tr.lastDaf,
    label: commitmentLabel(c),
  }
}
