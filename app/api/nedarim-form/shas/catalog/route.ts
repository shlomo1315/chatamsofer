import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { SEDARIM, TRACTATES, TOTAL_DAFIM } from '@/lib/shas/catalog'
import { activeCommitments, coverageOf, ensureCycle, getShasSettings } from '@/lib/shas/data'
import { fail, guard, ok } from '@/lib/shas/nedarimApi'

// GET /api/nedarim-form/shas/catalog — כל הסדרים והמסכתות, טווח הדפים של כל מסכת, ומה עוד פנוי.
// בלי מידע אישי (אין שמות לומדים). נקרא בפתיחת הטופס ואחרי כל קבלת דפים.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

export async function GET(request: NextRequest) {
  const g = await guard(request, 'catalog', 300)
  if ('res' in g) return g.res
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const [cycle, settings] = await Promise.all([ensureCycle(db), getShasSettings(db)])
  if (!cycle) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const { rows, error } = await activeCommitments(db, cycle)
  if (error) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const cov = new Map(coverageOf(rows).map((c) => [c.key, c]))
  const takenTotal = [...cov.values()].reduce((s, c) => s + c.taken, 0)
  return ok(g.origin, {
    open: settings.open,
    cycle: { label: cycle.label, yahrzeitDate: cycle.yahrzeit_date, round: cycle.current_round },
    totals: { dafim: TOTAL_DAFIM, taken: takenTotal, free: TOTAL_DAFIM - takenTotal },
    sedarim: SEDARIM.map((s) => ({
      key: s.key,
      name: s.name,
      tractates: TRACTATES.filter((t) => t.seder === s.key).map((t) => {
        const c = cov.get(t.key)!
        return {
          key: t.key, name: t.name, firstDaf: t.firstDaf, lastDaf: t.lastDaf,
          total: c.total, taken: c.taken,
          free: c.free.map((r) => ({ fromDaf: r.from, toDaf: r.to })),
        }
      }),
    })),
  })
}
