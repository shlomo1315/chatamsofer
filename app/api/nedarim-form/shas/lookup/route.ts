import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { findLearner } from '@/lib/shas/data'
import { fail, guard, idGate, ok } from '@/lib/shas/nedarimApi'
import { maskPhone } from '@/lib/shas/nedarimSession'

// GET /api/nedarim-form/shas/lookup?id_number=<ת"ז> — האם הת"ז רשומה (גרסה 2).
// 🔴 בלי שם, בלי עיר ובלי לימודים: אלה רק אחרי כניסה (login) עם הטלפון הרשום.
//    מחזיר רמז לטלפון (05X-XXX-4567) כדי שהנרשם יידע איזה מספר להקליד.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

async function handle(request: NextRequest) {
  const g = await guard(request, 'lookup', 60)
  if ('res' in g) return g.res
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const gate = await idGate(db, g.body.id_number ?? g.body.id, g.origin)
  if ('res' in gate) return gate.res
  const learner = await findLearner(db, gate.id)
  if (!learner) return ok(g.origin, { found: false })
  return ok(g.origin, { found: true, hasPhone: !!learner.phone, phoneHint: maskPhone(learner.phone) })
}

export const GET = handle
export const POST = handle
