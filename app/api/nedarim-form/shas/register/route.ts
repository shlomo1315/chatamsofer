import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { cleanPhone, isValidPhone, registerLearner } from '@/lib/shas/data'
import { fail, guard, idGate, ok } from '@/lib/shas/nedarimApi'

// POST /api/nedarim-form/shas/register — רישום לומד חדש.
// { id_number, first_name, family_name, phone, city }
// ת"ז שכבר רשומה (גם מהטלפון) — לא נדרסת: { ok: true, existing: true }.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

export async function POST(request: NextRequest) {
  const g = await guard(request, 'register', 30)
  if ('res' in g) return g.res
  if (typeof g.body.website === 'string' && g.body.website.trim()) return ok(g.origin, { existing: false }) // מלכודת
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const gate = await idGate(db, g.body.id_number ?? g.body.id, g.origin)
  if ('res' in gate) return gate.res

  const first = str(g.body.first_name, 60)
  const family = str(g.body.family_name, 60)
  const phone = cleanPhone(g.body.phone)
  const city = str(g.body.city, 80)
  if (!first || !family) return fail(g.origin, 400, 'bad_request', 'יש למלא שם פרטי ושם משפחה')
  if (!isValidPhone(phone)) return fail(g.origin, 400, 'bad_request', 'מספר טלפון לא תקין')
  if (!city) return fail(g.origin, 400, 'bad_request', 'יש למלא עיר מגורים')

  const res = await registerLearner(db, {
    idNumber: gate.id, fullName: `${first} ${family}`, phone, city, source: 'nedarim', isTest: !gate.settings.open,
  })
  if (!res.ok) return fail(g.origin, 500, 'server_error', 'השמירה נכשלה. נסו שוב.')
  return ok(g.origin, { existing: res.existing, learner: { fullName: res.learner.full_name ?? '', city: res.learner.city ?? '' } }, res.existing ? 200 : 201)
}
