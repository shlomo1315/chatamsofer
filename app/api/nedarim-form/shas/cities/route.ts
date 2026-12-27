import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'
import { preflight } from '@/lib/cors'
import { shasCities } from '@/lib/shas/cities'
import { fail, guard, ok } from '@/lib/shas/nedarimApi'

// GET /api/nedarim-form/shas/cities — רשימת הערים לבחירה בטופס הרישום. נתון ציבורי.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function OPTIONS(request: NextRequest) {
  return preflight(request.headers.get('origin'))
}

export async function GET(request: NextRequest) {
  const g = await guard(request, 'cities', 300)
  if ('res' in g) return g.res
  const db = getServiceClient()
  if (!db) return fail(g.origin, 500, 'server_error', 'שגיאת שרת')
  const cities = await shasCities(db).catch(() => [] as string[])
  if (!cities.length) return fail(g.origin, 500, 'server_error', 'רשימת הערים לא נטענה. נסו שוב.')
  return ok(g.origin, { cities })
}
