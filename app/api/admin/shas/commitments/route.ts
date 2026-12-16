import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { rangeLabel, tractateByKey } from '@/lib/shas/catalog'
import { cancelCommitment, commitmentLabel, ensureCycle, takeRange } from '@/lib/shas/data'
import { isUuid } from '@/lib/shas/admin'

// חלוקת הש"ס — התחייבויות (דפים שלומד קיבל על עצמו).
// POST   { learnerId, tractate, from?, to? } → קבלת דפים (בלי from/to = כל המסכת).
//        תפוס → 409 { error, reason: 'taken', free: [{from,to}], freeLabels: string[] }. קלט שגוי → 400.
// DELETE ?id=<commitmentId> → ביטול (מסומן, לא נמחק).
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function POST(request: NextRequest) {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  let body: Record<string, unknown> | null = null
  try { body = await request.json() } catch { /* נבדק מיד */ }
  if (!body || typeof body !== 'object' || !isUuid(body.learnerId)) {
    return NextResponse.json({ error: 'לומד לא תקין' }, { status: 400 })
  }

  const { data: learner } = await db.from('shas_learners').select('id').eq('id', body.learnerId).maybeSingle()
  if (!learner) return NextResponse.json({ error: 'הלומד לא נמצא' }, { status: 404 })
  const cycle = await ensureCycle(db)
  if (!cycle) return NextResponse.json({ error: 'טעינת המחזור נכשלה' }, { status: 500 })

  const res = await takeRange(db, { learner, cycle, tractate: body.tractate, from: body.from, to: body.to, source: 'admin' })
  if (!res.ok) {
    const tr = tractateByKey(String(body.tractate ?? ''))
    const free = res.free ?? []
    return NextResponse.json({
      error: res.error, reason: res.reason, free,
      freeLabels: tr ? free.map((r) => rangeLabel(tr, r.from, r.to)) : [],
    }, { status: res.reason === 'taken' ? 409 : res.reason === 'invalid' ? 400 : 500 })
  }

  if (!res.existing) {
    await logActivity(db, {
      userId: staff.userId, action: 'shas_commitment_take', entityType: 'shas_commitment', entityId: res.commitment.id,
      details: { learnerId: learner.id, tractate: res.commitment.tractate, from: res.commitment.from_daf, to: res.commitment.to_daf },
    })
  }
  return NextResponse.json({ ok: true, existing: res.existing, id: res.commitment.id, label: commitmentLabel(res.commitment) })
}

export async function DELETE(request: NextRequest) {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()

  const id = request.nextUrl.searchParams.get('id')
  if (!isUuid(id)) return NextResponse.json({ error: 'התחייבות לא תקינה' }, { status: 400 })

  const ok = await cancelCommitment(db, id, staff.email ?? staff.userId)
  if (!ok) return NextResponse.json({ error: 'ההתחייבות לא נמצאה או שכבר בוטלה' }, { status: 404 })

  await logActivity(db, { userId: staff.userId, action: 'shas_commitment_cancel', entityType: 'shas_commitment', entityId: id })
  return NextResponse.json({ ok: true })
}
