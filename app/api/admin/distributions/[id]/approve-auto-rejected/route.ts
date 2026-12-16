import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { distributionDisabledError } from '@/lib/distributionEnabled'
import { logActivity } from '@/lib/activityLog'
import { scopeAutoRejected, type AutoRejRow } from '@/lib/autoRejectedApproval'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 16.12.2026 (שלמה): "תאשר בחלוקת חנוכה את כל הנדחים אוטומטית — רק מי שאנחנו דחינו לא".
// נדחה אוטומטית = סדר הדורות (פחות מ-7 / דור 2–5 מחוץ לקובץ). בטלפון שומעים בכניסה
// לעדכן שוב את סדר הדורות (rejectionGate). נדחה ידנית — לא נוגעים.
// GET = תצוגה מקדימה בלבד. POST דורש confirm:true. שורה שסומנה "נדחה" בחלוקה
// עצמה נכללת רק כשביקשו במפורש (includeRowRejected).
// ─────────────────────────────────────────────────────────────────────────────

type Ben = { eligibility_status: string | null; deep_review_reason: string | null; rejection_reason: string | null }
type Row = { id: string; approval_status: string | null; center_id: string | null; card_number: string | null; beneficiary: Ben | Ben[] | null }

async function load(db: NonNullable<ReturnType<typeof getServiceClient>>, distributionId: string): Promise<AutoRejRow[]> {
  const { rows, error } = await fetchAllRows<Row>((from, to) => db
    .from('distribution_recipients')
    .select('id, approval_status, center_id, card_number, beneficiary:beneficiaries!inner(eligibility_status, deep_review_reason, rejection_reason)')
    .eq('distribution_id', distributionId)
    .eq('beneficiary.eligibility_status', 'rejected')
    .order('id', { ascending: true })
    .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>)
  if (error) throw new Error(error)
  return rows.map(r => {
    const b = Array.isArray(r.beneficiary) ? r.beneficiary[0] ?? null : r.beneficiary
    return { id: r.id, approval_status: r.approval_status, center_id: r.center_id, card_number: r.card_number,
      eligibility_status: b?.eligibility_status ?? null, deep_review_reason: b?.deep_review_reason ?? null, rejection_reason: b?.rejection_reason ?? null }
  })
}

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (!(await requirePermission('distributions', 'edit'))) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { id } = await ctx.params
  try {
    const s = scopeAutoRejected(await load(db, id))
    return NextResponse.json({ ...s.counts })
  } catch {
    return NextResponse.json({ error: 'טעינת הנתונים נכשלה' }, { status: 500 })
  }
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const staff = await requirePermission('distributions', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const { id } = await ctx.params
  const off = await distributionDisabledError(db, id)
  if (off) return NextResponse.json({ error: off }, { status: 409 })
  const body = await request.json().catch(() => ({})) as { confirm?: boolean; includeRowRejected?: boolean }
  if (!body.confirm) return NextResponse.json({ error: 'נדרש אישור מפורש' }, { status: 400 })

  let s
  try { s = scopeAutoRejected(await load(db, id)) } catch { return NextResponse.json({ error: 'טעינת הנתונים נכשלה' }, { status: 500 }) }
  const groups: [string[], string][] = [[s.pendingIds, 'pending']]
  if (body.includeRowRejected) groups.push([s.rowRejectedIds, 'rejected'])

  let approved = 0
  const now = new Date().toISOString()
  for (const [ids, from] of groups) {
    for (let i = 0; i < ids.length; i += 500) {
      const slice = ids.slice(i, i + 500)
      // 🔴 מרוץ: רק אם השורה עדיין במצב שנבדק ברגע הכתיבה
      const { data, error } = await db.from('distribution_recipients')
        .update({ approval_status: 'approved', approved_at: now })
        .in('id', slice).eq('approval_status', from).select('id')
      if (error) return NextResponse.json({ error: error.message, approved }, { status: 500 })
      approved += data?.length ?? 0
    }
  }

  console.log(`[approve-auto-rejected] חלוקה ${id}: ${approved} אושרו · ${staff.email ?? ''}`)
  await logActivity(db, {
    userId: staff.userId, action: 'distribution_approve_auto_rejected', entityType: 'distribution', entityId: id,
    details: { approved, includeRowRejected: !!body.includeRowRejected, counts: s.counts },
  }).catch(() => {})
  return NextResponse.json({ ok: true, approved })
}
