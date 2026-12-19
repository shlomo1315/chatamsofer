import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { cleanPhone, findLearner } from '@/lib/shas/data'
import { failedLoginsSince, logShasEvent } from '@/lib/shas/events'
import { LOCK_MINUTES, LOGIN_FAILED_MESSAGE, MAX_FAILED_LOGINS, fail, guard, idGate, learnerPayload, ok } from '@/lib/shas/nedarimApi'
import { issueShasSession } from '@/lib/shas/nedarimSession'

// POST /api/nedarim-form/shas/login — כניסת נרשם קיים: { id_number, phone } → session ל-30 דקות.
// 🔴 בלי קוד אימות (החלטת שלמה 18.12): הוכחת הזהות = הטלפון שרשום אצל הלומד.
// הודעה אחידה לכל כישלון (לא מגלה אם הת"ז או הטלפון שגויים). 5 כישלונות ברצף → נעילה ל-15 דקות.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

export async function POST(request: NextRequest) {
  const g = await guard(request, 'login', 30)
  if ('res' in g) return g.res
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const gate = await idGate(db, g.body.id_number ?? g.body.id, g.origin)
  if ('res' in gate) return gate.res

  const phone = cleanPhone(g.body.phone)
  const learner = await findLearner(db, gate.id)
  if (!learner) return fail(g.origin, 401, 'login_failed', LOGIN_FAILED_MESSAGE)
  if (!learner.phone) {
    return fail(g.origin, 409, 'no_phone', 'לא רשום מספר טלפון לתעודת זהות זו. לעדכון יש להתקשר לקו חלוקת הש"ס.')
  }

  const since = new Date(Date.now() - LOCK_MINUTES * 60_000).toISOString()
  if ((await failedLoginsSince(db, learner.id, since)) >= MAX_FAILED_LOGINS) {
    return fail(g.origin, 429, 'locked', `נחסמה הכניסה לאחר ${MAX_FAILED_LOGINS} ניסיונות שגויים. נסו שוב בעוד ${LOCK_MINUTES} דקות.`)
  }

  if (!phone || cleanPhone(learner.phone) !== phone) {
    await logShasEvent(db, { learnerId: learner.id, kind: 'login', source: 'nedarim', details: { ok: false } })
    return fail(g.origin, 401, 'login_failed', LOGIN_FAILED_MESSAGE)
  }

  const session = issueShasSession(learner.id, learner.id_number)
  if (!session) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  await logShasEvent(db, { learnerId: learner.id, kind: 'login', source: 'nedarim', details: { ok: true } })
  return ok(g.origin, { session: session.token, expiresAt: session.expiresAt, ...(await learnerPayload(db, learner)) })
}
