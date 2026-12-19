import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { cancelCommitment } from '@/lib/shas/data'
import { fail, guard, ok, sessionGate } from '@/lib/shas/nedarimApi'

// POST /api/nedarim-form/shas/cancel — ביטול התחייבות (גרסה 2).
// { session, commitment_id } — הטלפון כבר הוכח בכניסה. רק התחייבות של הלומד המחובר.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: NextRequest) {
  const g = await guard(request, 'cancel', 30)
  if ('res' in g) return g.res
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const s = await sessionGate(db, g.body, g.origin)
  if ('res' in s) return s.res
  const commitmentId = String(g.body.commitment_id ?? '').trim()
  if (!UUID_RE.test(commitmentId)) return fail(g.origin, 400, 'bad_request', 'מזהה התחייבות לא תקין')
  const done = await cancelCommitment(db, { id: commitmentId, by: 'נדרים פלוס', source: 'nedarim', learnerId: s.learner.id })
  if (!done) return fail(g.origin, 404, 'not_found', 'ההתחייבות לא נמצאה')
  return ok(g.origin, { cancelled: true })
}
