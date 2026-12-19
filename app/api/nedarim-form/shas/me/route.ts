import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { fail, guard, learnerPayload, ok, sessionGate } from '@/lib/shas/nedarimApi'

// GET /api/nedarim-form/shas/me?session=<...> — הנרשם המחובר והלימודים העדכניים שלו.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

async function handle(request: NextRequest) {
  const g = await guard(request, 'me', 120)
  if ('res' in g) return g.res
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const s = await sessionGate(db, g.body, g.origin)
  if ('res' in s) return s.res
  return ok(g.origin, await learnerPayload(db, s.learner))
}

export const GET = handle
export const POST = handle
