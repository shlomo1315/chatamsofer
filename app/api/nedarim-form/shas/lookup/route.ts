import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { ensureCycle, findLearner, learnerCommitments } from '@/lib/shas/data'
import { commitmentDto, fail, guard, idGate, ok } from '@/lib/shas/nedarimApi'

// GET /api/nedarim-form/shas/lookup?id_number=<ת"ז> — האם הת"ז רשומה, ומה קיבלה על עצמה.
// לומד שנרשם בטלפון מוכר כאן מיד (אותו מאגר).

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
  const cycle = await ensureCycle(db)
  if (!cycle) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const list = await learnerCommitments(db, learner.id, cycle.id)
  return ok(g.origin, {
    found: true,
    learner: { fullName: learner.full_name ?? '', city: learner.city ?? '', hasPhone: !!learner.phone },
    commitments: list.map(commitmentDto),
  })
}

export const GET = handle
export const POST = handle
