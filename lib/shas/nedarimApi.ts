// עזר משותף לנקודות הקצה של חלוקת הש"ס בנדרים פלוס (app/api/nedarim-form/shas/*).
// נדרים בונים את הטופס (צד לקוח) — אנחנו צד השרת. מפרט: docs/shas-nedarim-api.md (גרסה 2).
//
// 🔴 גרסה 2 (20.12): פרטים אישיים ופעולות רק עם session — אחרי כניסה (ת"ז + הטלפון הרשום) או רישום.
//    בלי קוד אימות (החלטת שלמה 18.12): ברישום הטלפון מוקלד פעמיים (phone + phone_confirm) והשרת בודק.
//
// ⚠️ ציבורי: הגבלת קצב, סוד משותף אופציונלי (SHAS_NEDARIM_TOKEN → ?token=), ניקוי ואימות בשרת.
// 🔴 לא לציבור עד שמוכן: כל עוד חלוקת הש"ס סגורה במסך הניהול, רק ת"ז שברשימת הבודקים
// יכולה לבדוק / להירשם / לקבל דפים (המאגר עצמו פתוח — אין בו מידע אישי).
import { type NextRequest, type NextResponse } from 'next/server'
import { jsonCors } from '@/lib/cors'
import { rateLimit, clientIpOrNull } from '@/lib/rateLimit'
import { safeEqual } from '@/lib/svix'
import { tractateByKey } from './catalog'
import { cleanIdNumber, commitmentLabel, ensureCycle, getShasSettings, isAllowed, learnerCommitments,
  type ShasCommitment, type ShasLearner, type ShasSettings } from './data'
import { verifyShasSession } from './nedarimSession'

export type ApiCode =
  | 'unauthorized' | 'rate_limited' | 'bad_request' | 'invalid_id' | 'closed' | 'not_registered'
  | 'invalid_range' | 'taken' | 'phone_mismatch' | 'not_found' | 'server_error'
  | 'login_failed' | 'locked' | 'no_phone' | 'phone_confirm_mismatch' | 'already_registered'
  | 'session_required' | 'session_expired' | 'invalid_city'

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

/** הודעה אחידה לכניסה כושלת — לא מגלה אם הת"ז או הטלפון שגויים. */
export const LOGIN_FAILED_MESSAGE = 'תעודת הזהות או מספר הטלפון אינם תואמים'
export const LOCK_MINUTES = 15
export const MAX_FAILED_LOGINS = 5

/**
 * הלומד המחובר: session תקף, הלומד קיים והת"ז שלו עדיין מורשית (מצב ניסיון = בודקים בלבד).
 * session מגיע בשדה session (גוף או query).
 */
export async function sessionGate(db: Parameters<typeof getShasSettings>[0], body: Record<string, unknown>, origin: string | null):
  Promise<{ learner: ShasLearner; settings: ShasSettings } | { res: NextResponse }> {
  const chk = verifyShasSession(body.session)
  if (!chk.ok) {
    return chk.reason === 'expired'
      ? { res: fail(origin, 401, 'session_expired', 'פג תוקף הכניסה. יש להיכנס שוב.') }
      : { res: fail(origin, 401, 'session_required', 'יש להיכנס עם תעודת זהות ומספר טלפון') }
  }
  const settings = await getShasSettings(db)
  if (!isAllowed(settings, { idNumber: chk.idNumber })) return { res: fail(origin, 403, 'closed', CLOSED_MESSAGE) }
  const { data } = await db.from('shas_learners')
    .select('id, id_number, full_name, phone, city, name_audio, city_audio, name_transcript, city_transcript, source, is_test, notes, created_at, updated_at')
    .eq('id', chk.learnerId).maybeSingle()
  const learner = data as ShasLearner | null
  if (!learner || learner.id_number !== chk.idNumber) return { res: fail(origin, 401, 'session_required', 'יש להיכנס עם תעודת זהות ומספר טלפון') }
  return { learner, settings }
}

/** הלומד והלימודים שלו בפורמט ה-API (אחרי כניסה בלבד). */
export async function learnerPayload(db: Parameters<typeof getShasSettings>[0], learner: ShasLearner) {
  const cycle = await ensureCycle(db)
  const list = cycle ? await learnerCommitments(db, learner.id, cycle.id) : []
  return {
    learner: { fullName: learner.full_name ?? '', city: learner.city ?? '' },
    commitments: list.map(commitmentDto),
  }
}
