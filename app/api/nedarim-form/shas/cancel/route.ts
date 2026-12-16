import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { cancelCommitment, cleanPhone, findLearner } from '@/lib/shas/data'
import { fail, guard, idGate, ok } from '@/lib/shas/nedarimApi'

// POST /api/nedarim-form/shas/cancel — ביטול התחייבות.
// { id_number, commitment_id, phone } — 🔴 רק עם הטלפון שרשום אצל הלומד (כמו בקו הטלפוני).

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
  const gate = await idGate(db, g.body.id_number ?? g.body.id, g.origin)
  if ('res' in gate) return gate.res
  const commitmentId = String(g.body.commitment_id ?? '').trim()
  if (!UUID_RE.test(commitmentId)) return fail(g.origin, 400, 'bad_request', 'מזהה התחייבות לא תקין')
  const learner = await findLearner(db, gate.id)
  if (!learner) return fail(g.origin, 404, 'not_registered', 'תעודת הזהות אינה רשומה בחלוקת הש"ס')
  const phone = cleanPhone(g.body.phone)
  if (!learner.phone || !phone || cleanPhone(learner.phone) !== phone) {
    return fail(g.origin, 403, 'phone_mismatch', 'ביטול אפשרי רק עם מספר הטלפון שרשום במערכת')
  }
  const done = await cancelCommitment(db, commitmentId, 'נדרים פלוס', learner.id)
  if (!done) return fail(g.origin, 404, 'not_found', 'ההתחייבות לא נמצאה')
  return ok(g.origin, { cancelled: true })
}
