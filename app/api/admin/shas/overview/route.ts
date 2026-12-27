import { NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { TOTAL_DAFIM } from '@/lib/shas/catalog'
import { coverageOf, ensureCycle, getShasSettings } from '@/lib/shas/data'
import { learnersWithCommitments, toAdminCommitment } from '@/lib/shas/adminData'

// חלוקת הש"ס — תמונת מצב למסך הניהול: מחזור, הגדרות, כיסוי לכל מסכת, וכל ההתחייבויות הפעילות עם שם הלומד.
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET() {
  if (!(await requirePermission('shas', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const cycle = await ensureCycle(db)
  if (!cycle) return NextResponse.json({ error: 'טעינת המחזור נכשלה' }, { status: 500 })

  let data: [Awaited<ReturnType<typeof getShasSettings>>, Awaited<ReturnType<typeof learnersWithCommitments>>]
  try {
    data = await Promise.all([getShasSettings(db), learnersWithCommitments(db, cycle)])
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'טעינת הנתונים נכשלה' }, { status: 500 })
  }
  const [settings, { learners, commitments }] = data
  const byId = new Map(learners.map((l) => [l.id, l]))
  const coverage = coverageOf(commitments)
  const taken = coverage.reduce((s, c) => s + c.taken, 0)

  return NextResponse.json({
    cycle,
    settings,
    coverage,
    totals: { taken, total: TOTAL_DAFIM, learners: learners.filter((l) => l.complete).length, commitments: commitments.length },
    commitments: commitments.map((c) => {
      const l = byId.get(c.learner_id)
      return {
        ...toAdminCommitment(c),
        learner_name: l?.full_name ?? null,
        learner_id_number: l?.id_number ?? null,
        learner_phone: l?.phone ?? null,
      }
    }),
  }, { headers: { 'Cache-Control': 'no-store' } })
}
