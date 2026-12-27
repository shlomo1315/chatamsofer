import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { logActivity } from '@/lib/activityLog'
import { CITY_NOT_IN_LIST, cityFromList, shasCities } from '@/lib/shas/cities'
import { cleanPhone, ensureCycle, isValidPhone, updateLearner } from '@/lib/shas/data'
import { learnersWithCommitments } from '@/lib/shas/adminData'
import { isUuid } from '@/lib/shas/admin'
import { deleteLearner } from '@/lib/shas/deleteLearner'

// חלוקת הש"ס — לומדים.
// GET   → { cycle, learners: AdminLearner[] } (כל הלומדים, עם ההתחייבויות הפעילות בסבב הנוכחי)
// POST  → 403: הרישום רק בטלפון ובנדרים.
// PATCH { id, fullName?, phone?, city?, notes? } → עדכון פרטים. כל שינוי נרשם ביומן הנרשם (לפני ← אחרי, מי שינה).
// DELETE ?id=<learnerId> → מחיקת נרשם לגמרי (לימודים, יומן והקלטות). הדפים מתפנים, והת"ז יכולה להירשם מחדש.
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

// 🔴 החלטת שלמה 18.12: אין הוספת לומד ממסך הניהול — הרישום רק בטלפון ובנדרים (חסום גם בפנייה ישירה).
export async function POST() {
  if (!(await requirePermission('shas', 'edit'))) return forbidden()
  return NextResponse.json({ error: 'הרישום נעשה בטלפון או בנדרים בלבד' }, { status: 403 })
}

export async function PATCH(request: NextRequest) {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const body = await readBody(request)
  if (!body || !isUuid(body.id)) return NextResponse.json({ error: 'לומד לא תקין' }, { status: 400 })

  const fullName = str(body.fullName, 120)
  let city = str(body.city, 80)
  const notes = str(body.notes, 1000)
  const phone = phoneField(body.phone)
  if (!phone.ok) return NextResponse.json({ error: 'מספר טלפון לא תקין' }, { status: 400 })
  if ((fullName === undefined && body.fullName !== undefined) || (city === undefined && body.city !== undefined) ||
      (notes === undefined && body.notes !== undefined)) {
    return NextResponse.json({ error: 'פרטים לא תקינים' }, { status: 400 })
  }
  if (body.fullName !== undefined && !fullName) return NextResponse.json({ error: 'השם לא יכול להיות ריק' }, { status: 400 })

  const { data: exists } = await db.from('shas_learners').select('id, city').eq('id', body.id).maybeSingle()
  if (!exists) return NextResponse.json({ error: 'הלומד לא נמצא' }, { status: 404 })

  // 🔴 עיר חדשה רק מתוך הרשימה. עיר ישנה שלא שונתה, או מחיקת העיר, אינן חוסמות שמירה של שאר הפרטים.
  if (city && city !== exists.city) {
    city = cityFromList(city, await shasCities(db).catch(() => []))
    if (!city) return NextResponse.json({ error: CITY_NOT_IN_LIST }, { status: 400 })
  }

  const ok = await updateLearner(db, body.id, { fullName, phone: phone.value, city, notes }, { source: 'admin', actor: staff.email ?? staff.userId })
  if (!ok) return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })

  await logActivity(db, {
    userId: staff.userId, action: 'shas_learner_update', entityType: 'shas_learner', entityId: body.id,
    details: { fields: ['fullName', 'phone', 'city', 'notes'].filter((k) => body[k] !== undefined) },
  })
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: NextRequest) {
  const staff = await requirePermission('shas', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const id = request.nextUrl.searchParams.get('id')
  if (!isUuid(id)) return NextResponse.json({ error: 'לומד לא תקין' }, { status: 400 })

  const res = await deleteLearner(db, id)
  if (!res.ok) {
    return res.reason === 'not_found'
      ? NextResponse.json({ error: 'הנרשם לא נמצא או שכבר נמחק' }, { status: 404 })
      : NextResponse.json({ error: 'המחיקה נכשלה' }, { status: 500 })
  }
  // היומן של הנרשם נמחק איתו — לכן המחיקה נרשמת ביומן הכללי
  await logActivity(db, {
    userId: staff.userId, action: 'shas_learner_delete', entityType: 'shas_learner', entityId: id,
    details: { name: res.name, isTest: res.isTest, commitments: res.commitments, recordings: res.recordings },
  })
  return NextResponse.json({ ok: true })
}
