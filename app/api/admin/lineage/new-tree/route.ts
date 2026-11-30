import { randomUUID } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { logActivity } from '@/lib/activityLog'
import {
  ACTION_APPROVED, ACTION_UNDONE, batchNote, buildLog, checkUndo, generationStats, isBlocked,
  planNewTreeApproval, type NewTreeNode,
} from '@/lib/lineageNewTree'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// לשונית "עץ הדורות החדש" (app/admin/lineage/new-tree).
//
// GET  — כל הצמתים (שדות דקים), מספרי הדורות והיומן. קריאה בלבד.
// POST — { action:'approve', nodeId } | { action:'undo', batchId }
//
// 🔴 האישור עולה ולא יורד: נכתבים רק מזהי planApproveChain (האדם ואבותיו
// הממתינים). אף צאצא לא נכנס לעדכון, והעדכון מצמצם גם ל-status ממתין.
// ⚠️ החישוב והחסימה (כפילות/פסול) נעשים מחדש בשרת — לא סומכים על הלקוח.
// ─────────────────────────────────────────────────────────────────────────────

const COLS = 'id, name, parent_id, generation, status, relation, approved_at, approved_by, approval_source, approval_note'
const CHUNK = 200

type Admin = NonNullable<ReturnType<typeof getServiceClient>>

async function loadNodes(admin: Admin) {
  return fetchAllRows<NewTreeNode>((f, t) => admin.from('lineage_nodes').select(COLS).order('id').range(f, t))
}

async function loadNotDup(admin: Admin) {
  const r = await fetchAllRows<{ node_a: string; node_b: string }>((f, t) =>
    admin.from('lineage_not_duplicates').select('node_a, node_b').range(f, t))
  const set = new Set<string>()
  for (const p of r.rows) set.add(p.node_a < p.node_b ? `${p.node_a}|${p.node_b}` : `${p.node_b}|${p.node_a}`)
  return { set, error: r.error }
}

export async function GET() {
  const auth = await requirePermission('lineage', 'edit')
  if (!auth) return forbidden()
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const [nodes, notDup, logRes] = await Promise.all([
    loadNodes(admin),
    loadNotDup(admin),
    admin.from('activity_log').select('action, user_id, created_at, details')
      .in('action', [ACTION_APPROVED, ACTION_UNDONE]).order('created_at', { ascending: false }).limit(200),
  ])
  if (nodes.error || notDup.error || logRes.error) {
    return NextResponse.json({ error: 'שגיאה בטעינת הנתונים' }, { status: 500 })
  }

  const rows = (logRes.data ?? []) as { action: string; user_id: string | null; created_at: string; details: Record<string, unknown> | null }[]
  const userIds = [...new Set(rows.map(r => r.user_id).filter((x): x is string => !!x))]
  const staff = new Map<string, string>()
  if (userIds.length) {
    const { data } = await admin.from('profiles').select('id, full_name').in('id', userIds)
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) if (p.full_name) staff.set(p.id, p.full_name)
  }

  const now = new Date()
  const isAdmin = auth.role === 'admin'
  const log = buildLog(rows, staff).slice(0, 30)
    .map(l => ({ ...l, canUndo: !l.undone && checkUndo(nodes.rows, l.batchId, now, isAdmin).ok }))

  return NextResponse.json({
    nodes: nodes.rows.map(n => ({ id: n.id, name: n.name, parent_id: n.parent_id, generation: n.generation, status: n.status, relation: n.relation })),
    generations: generationStats(nodes.rows),
    notDup: [...notDup.set],
    log,
    generatedAt: now.toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const body = await req.json().catch(() => null) as { action?: string; nodeId?: string; batchId?: string } | null
  if (!body) return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })

  const loaded = await loadNodes(admin)
  if (loaded.error) return NextResponse.json({ error: 'שגיאה בטעינת העץ' }, { status: 500 })
  const nodes = loaded.rows

  if (body.action === 'approve') {
    const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
    const self = nodes.find(n => n.id === nodeId)
    if (!self) return NextResponse.json({ error: 'האדם לא נמצא בעץ' }, { status: 404 })

    const notDup = await loadNotDup(admin)
    if (notDup.error) return NextResponse.json({ error: 'שגיאה בטעינת הכפילויות' }, { status: 500 })

    const plan = planNewTreeApproval(nodes, nodeId, notDup.set)
    if (!plan.steps.length) return NextResponse.json({ error: 'האדם כבר מאושר' }, { status: 409 })
    if (isBlocked(plan)) return NextResponse.json({ error: 'יש בעיה בשרשרת. אי אפשר לאשר', blocked: plan.blocked }, { status: 409 })

    const ids = plan.steps.map(s => s.id)
    const batchId = randomUUID()
    const at = new Date().toISOString()
    const patch = {
      status: 'verified', approval_source: 'staff', approved_at: at, approved_by: staff.userId,
      approval_note: batchNote(batchId, nodeId), updated_at: at,
    }
    let changed = 0
    for (let i = 0; i < ids.length; i += CHUNK) {
      // ⚠️ .eq('status','pending') — לא דורסים מי שאושר בינתיים ע"י אחר
      const { data, error } = await admin.from('lineage_nodes').update(patch)
        .in('id', ids.slice(i, i + CHUNK)).eq('status', 'pending').select('id')
      if (error) return NextResponse.json({ error: error.message, changed }, { status: 500 })
      changed += data?.length ?? 0
    }
    invalidateLineageCache()
    await logActivity(admin, {
      userId: staff.userId, action: ACTION_APPROVED, entityType: 'lineage_node', entityId: nodeId,
      details: { batchId, selfId: nodeId, selfName: self.name, ids, count: ids.length },
    })
    return NextResponse.json({ ok: true, batchId, changed, ids })
  }

  if (body.action === 'undo') {
    const batchId = typeof body.batchId === 'string' ? body.batchId : ''
    if (!batchId) return NextResponse.json({ error: 'חסר מזהה אישור' }, { status: 400 })
    const check = checkUndo(nodes, batchId, new Date(), staff.role === 'admin')
    if (!check.ok) return NextResponse.json({ error: check.error, reason: check.reason }, { status: 409 })

    const at = new Date().toISOString()
    let changed = 0
    for (let i = 0; i < check.ids.length; i += CHUNK) {
      const { data, error } = await admin.from('lineage_nodes').update({
        status: 'pending', approval_source: null, approved_at: null, approved_by: null, approval_note: null, updated_at: at,
      }).in('id', check.ids.slice(i, i + CHUNK)).select('id')
      if (error) return NextResponse.json({ error: error.message, changed }, { status: 500 })
      changed += data?.length ?? 0
    }
    invalidateLineageCache()
    await logActivity(admin, {
      userId: staff.userId, action: ACTION_UNDONE, entityType: 'lineage_node', entityId: check.ids[0],
      details: { batchId, ids: check.ids, count: changed },
    })
    return NextResponse.json({ ok: true, changed })
  }

  return NextResponse.json({ error: 'פעולה לא מוכרת' }, { status: 400 })
}
