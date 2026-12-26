import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { CITY_NOT_IN_LIST, cityFromList, shasCities } from '@/lib/shas/cities'
import { cleanPhone, isValidPhone, registerLearner } from '@/lib/shas/data'
import { fail, guard, idGate, ok } from '@/lib/shas/nedarimApi'
import { issueShasSession } from '@/lib/shas/nedarimSession'

// POST /api/nedarim-form/shas/register — רישום לומד חדש (גרסה 2).
// { id_number, first_name, family_name, phone, phone_confirm, city }
// 🔴 בלי קוד אימות: הטלפון מוקלד פעמיים ושני השדות חייבים להיות זהים (phone_confirm_mismatch).
// הצלחה → 201 עם session (בלי כניסה נוספת). ת"ז שכבר רשומה → 409 already_registered, בלי שום פרט עליה.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export async function POST(request: NextRequest) {
  const g = await guard(request, 'register', 30)
  if ('res' in g) return g.res
  if (typeof g.body.website === 'string' && g.body.website.trim()) return ok(g.origin, {}) // מלכודת
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const gate = await idGate(db, g.body.id_number ?? g.body.id, g.origin)
  if ('res' in gate) return gate.res

  const first = str(g.body.first_name, 60)
  const family = str(g.body.family_name, 60)
  const phone = cleanPhone(g.body.phone)
  const confirm = cleanPhone(g.body.phone_confirm)
  const rawCity = str(g.body.city, 80)
  if (!first || !family) return fail(g.origin, 400, 'bad_request', 'יש למלא שם פרטי ושם משפחה')
  if (!isValidPhone(phone)) return fail(g.origin, 400, 'bad_request', 'מספר טלפון לא תקין')
  if (phone !== confirm) return fail(g.origin, 400, 'phone_confirm_mismatch', 'שני מספרי הטלפון שהוקלדו אינם זהים')
  if (!rawCity) return fail(g.origin, 400, 'bad_request', 'יש למלא עיר מגורים')
  // 🔴 העיר רק מתוך הרשימה (GET /cities), ונשמרת באיות שברשימה — גם אם הטופס שלח טקסט חופשי
  const cities = await shasCities(db).catch(() => [] as string[])
  if (!cities.length) return fail(g.origin, 500, 'server_error', 'רשימת הערים לא נטענה. נסו שוב.')
  const city = cityFromList(rawCity, cities)
  if (!city) return fail(g.origin, 400, 'invalid_city', CITY_NOT_IN_LIST)

  const res = await registerLearner(db, {
    idNumber: gate.id, fullName: `${first} ${family}`, phone, city, source: 'nedarim', isTest: !gate.settings.open,
  })
  if (!res.ok) return fail(g.origin, 500, 'server_error', 'השמירה נכשלה. נסו שוב.')
  if (res.existing) {
    return fail(g.origin, 409, 'already_registered', 'תעודת הזהות כבר רשומה בחלוקת הש"ס. יש להיכנס עם מספר הטלפון הרשום.')
  }
  const session = issueShasSession(res.learner.id, res.learner.id_number)
  if (!session) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  return ok(g.origin, {
    session: session.token, expiresAt: session.expiresAt,
    learner: { fullName: res.learner.full_name ?? '', city: res.learner.city ?? '' }, commitments: [],
  }, 201)
}
