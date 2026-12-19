import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { ensureCycle, takeRange } from '@/lib/shas/data'
import { commitmentDto, fail, guard, ok, sessionGate } from '@/lib/shas/nedarimApi'

// POST /api/nedarim-form/shas/commit — קבלת דפים על עצמו (גרסה 2: דורש session).
// { session, tractate, from_daf?, to_daf? } — בלי from_daf/to_daf = המסכת כולה; רק from_daf = דף אחד.
// 🔴 דף נלקח פעם אחת: תפוס → 409 עם הדפים הפנויים במסכת. אותה בקשה פעמיים → אותה התחייבות (existing).

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

export async function POST(request: NextRequest) {
  const g = await guard(request, 'commit', 60)
  if ('res' in g) return g.res
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const s = await sessionGate(db, g.body, g.origin)
  if ('res' in s) return s.res
  const cycle = await ensureCycle(db)
  if (!cycle) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')

  const res = await takeRange(db, {
    learner: s.learner, cycle, tractate: g.body.tractate, from: g.body.from_daf, to: g.body.to_daf ?? g.body.from_daf, source: 'nedarim',
  })
  if (res.ok) return ok(g.origin, { existing: res.existing, commitment: commitmentDto(res.commitment) }, res.existing ? 200 : 201)
  if (res.reason === 'invalid') return fail(g.origin, 400, 'invalid_range', res.error)
  if (res.reason === 'taken') {
    return fail(g.origin, 409, 'taken', res.error, { free: (res.free ?? []).map((r) => ({ fromDaf: r.from, toDaf: r.to })) })
  }
  return fail(g.origin, 500, 'server_error', 'השמירה נכשלה. נסו שוב.')
}
