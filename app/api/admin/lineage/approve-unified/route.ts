// ─────────────────────────────────────────────────────────────────────────────
// 🔴 האישור האחיד (13.12): כתובת אחת לתצוגה המקדימה ולביצוע, לכל המסכים —
// העץ החדש, "אישור יחוס" בכרטסת, העץ הקטן שבכרטסת וצ'יפ של דור בכרטסת.
// הכללים: lib/lineageApproveUnified.ts.
//
// GET  ?nodeId=… | ?beneficiaryId=…[&generation=N]  → מה יאושר, מה יתאחד, מה חוסם
// POST { nodeId | beneficiaryId [+ generation], acceptMerges?, confirmOutside?, from }
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { previewUnifiedApproval, runUnifiedApproval, type UnifiedStart } from '@/lib/lineageApproveUnified'

export const dynamic = 'force-dynamic'

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null }

export async function GET(req: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  const sp = req.nextUrl.searchParams
  const start: UnifiedStart = { nodeId: str(sp.get('nodeId')), beneficiaryId: str(sp.get('beneficiaryId')), generation: num(sp.get('generation')) }
  if (!start.nodeId && !start.beneficiaryId) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })
  try {
    const accept = (sp.get('accept') ?? '').split(',').filter(Boolean)
    const p = await previewUnifiedApproval(db, start, { isAdmin: staff.role === 'admin', accept })
    return NextResponse.json({ ...p, isAdmin: staff.role === 'admin' })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'שגיאה' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }
  const start: UnifiedStart = { nodeId: str(body.nodeId), beneficiaryId: str(body.beneficiaryId), generation: num(body.generation) }
  if (!start.nodeId && !start.beneficiaryId) return NextResponse.json({ error: 'חסר מזהה' }, { status: 400 })
  const accept = Array.isArray(body.acceptMerges) ? body.acceptMerges.filter((x): x is string => typeof x === 'string') : []

  const r = await runUnifiedApproval(db, start, {
    userId: staff.userId, isAdmin: staff.role === 'admin', accept,
    confirmOutside: body.confirmOutside === true, from: str(body.from) ?? 'unknown',
    beneficiaryId: start.beneficiaryId,
  })
  if (!r.ok) {
    const status = r.code === 'not_found' ? 404 : r.code === 'failed' ? 500 : 409
    return NextResponse.json({ error: r.error, code: r.code, plan: r.plan }, { status })
  }
  return NextResponse.json({
    ok: true, batchId: r.batchId, selfId: r.selfId, ids: r.approved, changed: r.approved.length,
    merged: r.merged, movedFamilies: r.movedFamilies, refAdded: r.refAdded,
    released: r.after?.released ?? 0, reasonsUpdated: r.after?.reasonsUpdated ?? 0, refFollowed: r.after?.refFollowed ?? 0,
  })
}
