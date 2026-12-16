import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { cleanIdNumber, cleanPhone, ensureCycle, isValidPhone, registerLearner, updateLearner } from '@/lib/shas/data'
import { learnersWithCommitments } from '@/lib/shas/adminData'
import { isUuid } from '@/lib/shas/admin'

// חלוקת הש"ס — לומדים.
// GET   → { cycle, learners: AdminLearner[] } (כל הלומדים, עם ההתחייבויות הפעילות בסבב הנוכחי)
// POST  { idNumber, fullName, phone?, city?, notes? } → רישום ידני (source 'admin'). ת"ז קיימת → 409.
// PATCH { id, fullName?, phone?, city?, notes? } → עדכון פרטים.
// ⚠️ כל נתיב מגן על עצמו: ה-middleware אינו מכסה /api כלל.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const str = (v: unknown, max: number): string | null | undefined =>
  v === undefined ? undefined : v === null ? null : typeof v === 'string' && v.trim().length <= max ? v.trim() : undefined

async function readBody(request: NextRequest): Promise<Record<string, unknown> | null> {
  try {
    const b = await request.json()
    return b && typeof b === 'object' ? b as Record<string, unknown> : null
  } catch { return null }
}

/** טלפון: ריק מותר (נמחק), אחרת חייב להיות תקין. */
function phoneField(v: unknown): { ok: true; value: string | null | undefined } | { ok: false } {
  const s = str(v, 40)
  if (s === undefined) return v === undefined ? { ok: true, value: undefined } : { ok: false }
  if (!s) return { ok: true, value: null }
  const p = cleanPhone(s)
  return isValidPhone(p) ? { ok: true, value: p } : { ok: false }
}

export async function GET() {
  if (!(await requirePermission('shas', 'view'))) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const cycle = await ensureCycle(db)
  if (!cycle) return NextResponse.json({ error: 'טעינת המחזור נכשלה' }, { status: 500 })
  try {
    const { learners } = await learnersWithCommitments(db, cycle)
    return NextResponse.json({ cycle, learners }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    return NextResponse.json({ error: 'טעינת הלומדים נכשלה' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const body = await readBody(request)
  if (!body) return NextResponse.json({ error: 'גוף בקשה שגוי' }, { status: 400 })

  const idNumber = cleanIdNumber(body.idNumber)
  if (!idNumber) return NextResponse.json({ error: 'מספר תעודת זהות לא תקין' }, { status: 400 })
  const fullName = str(body.fullName, 120)
  if (!fullName) return NextResponse.json({ error: 'חסר שם מלא' }, { status: 400 })
  const phone = phoneField(body.phone)
  if (!phone.ok) return NextResponse.json({ error: 'מספר טלפון לא תקין' }, { status: 400 })
  const city = str(body.city, 80)
  const notes = str(body.notes, 1000)
  if (city === undefined && body.city !== undefined) return NextResponse.json({ error: 'עיר לא תקינה' }, { status: 400 })
  if (notes === undefined && body.notes !== undefined) return NextResponse.json({ error: 'הערה ארוכה מדי' }, { status: 400 })

  const res = await registerLearner(db, { idNumber, fullName, phone: phone.value, city, notes, source: 'admin' })
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: 500 })
  if (res.existing) {
    return NextResponse.json({
      error: `לומד עם ת"ז ${idNumber} כבר רשום${res.learner.full_name ? ` (${res.learner.full_name})` : ''}`,
      learnerId: res.learner.id,
    }, { status: 409 })
  }

  await logActivity(db, {
    userId: staff.userId, action: 'shas_learner_create', entityType: 'shas_learner', entityId: res.learner.id,
    details: { source: 'admin' },
  })
  return NextResponse.json({ ok: true, learnerId: res.learner.id })
}

export async function PATCH(request: NextRequest) {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const body = await readBody(request)
  if (!body || !isUuid(body.id)) return NextResponse.json({ error: 'לומד לא תקין' }, { status: 400 })

  const fullName = str(body.fullName, 120)
  const city = str(body.city, 80)
  const notes = str(body.notes, 1000)
  const phone = phoneField(body.phone)
  if (!phone.ok) return NextResponse.json({ error: 'מספר טלפון לא תקין' }, { status: 400 })
  if ((fullName === undefined && body.fullName !== undefined) || (city === undefined && body.city !== undefined) ||
      (notes === undefined && body.notes !== undefined)) {
    return NextResponse.json({ error: 'פרטים לא תקינים' }, { status: 400 })
  }
  if (body.fullName !== undefined && !fullName) return NextResponse.json({ error: 'השם לא יכול להיות ריק' }, { status: 400 })

  const { data: exists } = await db.from('shas_learners').select('id').eq('id', body.id).maybeSingle()
  if (!exists) return NextResponse.json({ error: 'הלומד לא נמצא' }, { status: 404 })

  const ok = await updateLearner(db, body.id, { fullName, phone: phone.value, city, notes })
  if (!ok) return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })

  await logActivity(db, {
    userId: staff.userId, action: 'shas_learner_update', entityType: 'shas_learner', entityId: body.id,
    details: { fields: ['fullName', 'phone', 'city', 'notes'].filter((k) => body[k] !== undefined) },
  })
  return NextResponse.json({ ok: true })
}
