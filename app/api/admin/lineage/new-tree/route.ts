import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { logActivity } from '@/lib/activityLog'
import { guardDowngrade, protectedMessage, type GuardNode } from '@/lib/lineageStatusGuard'
import {
  ACTION_BULK_REJECTED, ACTION_BULK_REJECT_UNDONE, MAX_BULK_ROOTS, cleanRootIds, type BulkBatch,
} from '@/lib/lineageBulkReject'
import {
  ACTION_APPROVED, ACTION_REJECTED, ACTION_UNDONE, UNDO_WINDOW_MS, buildLog, checkUndo, generationStats, 
  planNewTreeRejection, planNewTreePending, ACTION_PENDING, cleanRejectReason, registrantsToReject, type NewTreeNode,
} from '@/lib/lineageNewTree'
import { runSmartApproval, undoSmartMerges } from '@/lib/lineageSmartApproveRun'
import { findConnectCandidates, type CandBen } from '@/lib/lineageConnectCandidates'
import { lineageIdentityKey } from '@/lib/lineageNameFormat'
import { coupleKey, invalidateApprovedRef } from '@/lib/lineageApprovedRef'
import { addApprovedChainToRef, removeRefKeys, bumpApprovedTreeCache } from '@/lib/lineageApprovedRefInsert'
import { releaseDeepReviewInBackground } from '@/lib/deepReviewAutoRelease'
import { sendLineageRejectedNoticesInBackground } from '@/lib/lineageRejectNotice'

/** אחרי כל שינוי בקובץ המאושר: שלושת המטמונים (כרטסות, עץ, מסך המאושרים). */
function refChanged() { invalidateApprovedRef(); invalidateLineageCache(); bumpApprovedTreeCache() }

/**
 * 🔴 (06.12) אישור בעץ החדש = דורות 2–5 שבשרשרת נכנסים לקובץ המאושר.
 * כשל כאן לא מפיל את האישור: מה שלא נכנס חוזר ב-skipped ונרשם ביומן.
 */
async function addChainToRefSafe(admin: Admin, selfId: string) {
  try {
    const r = await addApprovedChainToRef(admin, selfId)
    if (r.approved.length) refChanged()
    // "כבר מאושר" אינו דילוג של ממש — רק מה שלא נכנס מסיבה אחרת.
    return { added: r.approved, skipped: r.skipped.filter(s => s.reason !== 'כבר מאושר'), error: null as string | null }
  } catch (e) {
    console.error('[new-tree approve → approved_ref]', e)
    return { added: [], skipped: [], error: e instanceof Error ? e.message : String(e) }
  }
}

/** ביטול אצווה: מוריד מהקובץ את מה שהאצווה הכניסה (לפני השומר, כדי שלא יחסום אותם). */
async function removeBatchRefs(admin: Admin, batchId: string) {
  try {
    const { data } = await admin.from('activity_log').select('details')
      .eq('action', ACTION_APPROVED).eq('details->>batchId', batchId).limit(1).maybeSingle()
    const keys = ((data as { details?: { refAdded?: unknown } } | null)?.details?.refAdded)
    const list = Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : []
    if (!list.length) return { removed: [] as string[], kept: [] as string[] }
    const r = await removeRefKeys(admin, list)
    if (r.removed.length) refChanged()
    return r
  } catch (e) {
    console.error('[new-tree undo → approved_ref]', e)
    return { removed: [] as string[], kept: [] as string[] }
  }
}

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

const COLS = 'id, name, parent_id, generation, status, relation, approved_at, approved_by, approval_source, approval_note, rejection_reason'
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

  // יומן הדחיות המרוכזות. טבלה שעוד לא נוצרה (המיגרציה לא רצה) לא מפילה את המסך.
  const batchRes = await admin.from('lineage_reject_batches')
    .select('id, reason, node_count, reg_count, created_at, created_by, undone_at').order('created_at', { ascending: false }).limit(30)
  const batches = (batchRes.error ? [] : (batchRes.data ?? [])) as BulkBatch[]
  const byIds = [...new Set(batches.map(b => b.created_by).filter((x): x is string => !!x && !staff.has(x)))]
  if (byIds.length) {
    const { data } = await admin.from('profiles').select('id, full_name').in('id', byIds)
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) if (p.full_name) staff.set(p.id, p.full_name)
  }
  const rejectBatches = batches.map(b => ({ ...b, by: (b.created_by && staff.get(b.created_by)) || 'מישהו מהצוות' }))

  const now = new Date()
  const isAdmin = auth.role === 'admin'
  const log = buildLog(rows, staff).slice(0, 30)
    .map(l => {
      const c = checkUndo(nodes.rows, l.batchId, now, isAdmin)
      // אצווה של איחודים בלבד: ניתנת לביטול באותו חלון זמן (5 דקות, אחר כך מנהל).
      const mergeOnly = !c.ok && c.reason === 'gone' && (l.merged ?? 0) > 0
        && (isAdmin || now.getTime() - Date.parse(l.at) <= UNDO_WINDOW_MS)
      return { ...l, canUndo: !l.undone && (c.ok || mergeOnly) }
    })

  return NextResponse.json({
    nodes: nodes.rows.map(n => ({ id: n.id, name: n.name, parent_id: n.parent_id, generation: n.generation, status: n.status, relation: n.relation, rejection_reason: n.rejection_reason ?? null })),
    generations: generationStats(nodes.rows),
    notDup: [...notDup.set],
    log,
    rejectBatches,
    isAdmin,
    generatedAt: now.toISOString(),
  }, { headers: { 'Cache-Control': 'no-store' } })
}

interface BulkBody { action: string; rootIds?: unknown; reason?: unknown; batchId?: unknown }

const BULK_ERRORS: Record<string, [string, number]> = {
  REASON_REQUIRED: ['חובה לכתוב סיבת דחייה', 400],
  BATCH_NOT_FOUND: ['הדחייה לא נמצאה ביומן', 404],
  ALREADY_UNDONE: ['הדחייה הזו כבר בוטלה', 409],
  ANCESTOR_REJECTED: ['אי אפשר לבטל: אחד ההורים עדיין נדחה. מבטלים קודם את הדחייה של ההורה', 409],
}
const bulkError = (message: string) => {
  const key = Object.keys(BULK_ERRORS).find(k => message.includes(k))
  return key
    ? NextResponse.json({ error: BULK_ERRORS[key][0] }, { status: BULK_ERRORS[key][1] })
    : NextResponse.json({ error: 'הפעולה נכשלה, לא שונה דבר' }, { status: 500 })
}

// דחייה מרוכזת: תצוגה מקדימה, ביצוע וביטול. הכול בפונקציות אטומיות במסד (הכול או כלום).
async function bulk(admin: Admin, userId: string, body: BulkBody) {
  if (body.action === 'bulk-undo') {
    const batchId = typeof body.batchId === 'string' ? body.batchId : ''
    if (!batchId) return NextResponse.json({ error: 'חסר מזהה דחייה' }, { status: 400 })
    const { data, error } = await admin.rpc('lineage_reject_undo', { p_batch: batchId, p_user: userId })
    if (error) return bulkError(error.message)
    invalidateLineageCache()
    await logActivity(admin, {
      userId, action: ACTION_BULK_REJECT_UNDONE, entityType: 'lineage_node', entityId: batchId, details: { batchId, ...(data as object) },
    })
    releaseDeepReviewInBackground(admin, { userId, source: 'new_tree_bulk_undo' })
    return NextResponse.json({ ok: true, ...(data as object) })
  }

  const rootIds = cleanRootIds(body.rootIds)
  if (!rootIds) return NextResponse.json({ error: `בחר בין 1 ל-${MAX_BULK_ROOTS} משפחות` }, { status: 400 })

  if (body.action === 'bulk-preview') {
    const { data, error } = await admin.rpc('lineage_reject_preview', { p_roots: rootIds })
    if (error) return bulkError(error.message)
    return NextResponse.json({ ok: true, preview: data })
  }

  const reason = cleanRejectReason(body.reason)
  if (!reason) return NextResponse.json({ error: 'חובה לכתוב סיבת דחייה (עד 500 תווים)' }, { status: 400 })
  const { data, error } = await admin.rpc('lineage_reject_bulk', { p_roots: rootIds, p_reason: reason, p_user: userId })
  if (error) return bulkError(error.message)
  const res = data as { batchId: string | null; nodes: number; registrants: number; families: number }
  if (!res.batchId) return NextResponse.json({ error: 'כל הנבחרים כבר נדחו' }, { status: 409 })
  invalidateLineageCache()
  await logActivity(admin, {
    userId, action: ACTION_BULK_REJECTED, entityType: 'lineage_node', entityId: res.batchId,
    details: { reason, rootIds, ...res },
  })
  // 🔴 (06.12) מייל "לא קיים כזה דור" לכל משפחה שנדחתה בדחייה הזו. מי שנדחה כבר
  // לפני כן (status בצילום = rejected) לא נדחה עכשיו — ולא מקבל.
  void (async () => {
    const { data: snap } = await admin.from('lineage_reject_batches').select('reg_snapshot').eq('id', res.batchId!).maybeSingle()
    const regs = ((snap as { reg_snapshot?: { id: string; status: string | null }[] } | null)?.reg_snapshot ?? [])
      .filter(r => r.status !== 'rejected').map(r => r.id)
    sendLineageRejectedNoticesInBackground(admin, regs, reason, { userId, source: 'new_tree_bulk_reject' })
  })().catch(e => console.error('[new-tree bulk-reject notice]', e))
  releaseDeepReviewInBackground(admin, { userId, source: 'new_tree_bulk_reject' })
  return NextResponse.json({ ok: true, ...res })
}

export async function POST(req: NextRequest) {
  const staff = await requirePermission('lineage', 'edit')
  if (!staff) return forbidden()
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const body = await req.json().catch(() => null) as { action?: string; nodeId?: string; batchId?: string; reason?: unknown; acceptMerges?: unknown; parentId?: unknown; name?: unknown; relation?: unknown } | null
  if (!body) return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })

  if (body.action === 'bulk-preview' || body.action === 'bulk-reject' || body.action === 'bulk-undo') {
    return bulk(admin, staff.userId, body as BulkBody)
  }

  const loaded = await loadNodes(admin)
  if (loaded.error) return NextResponse.json({ error: 'שגיאה בטעינת העץ' }, { status: 500 })
  const nodes = loaded.rows

  // 🔗 (03.12) "לא אותו אדם" — הצעת מיזוג לפי דמיון שם שהמנהל דחה. נשמר לכל
  // זוג בקבוצה, כך שההצעה לא חוזרת. רק אחים (אותו הורה) — זו ההצעה היחידה שמוצגת.
  // ביטול "לא אותו אדם" (מההודעה בתחתית) — מוחק רק את הזוגות שנוספו באותה פעולה.
  if (body.action === 'not-dup-undo') {
    const raw = (body as { pairs?: unknown }).pairs
    const pairs = Array.isArray(raw)
      ? raw.filter((p): p is [string, string] => Array.isArray(p) && p.length === 2 && p.every(x => typeof x === 'string')).slice(0, 200)
      : []
    if (!pairs.length) return NextResponse.json({ error: 'אין מה לבטל' }, { status: 400 })
    for (const [x, y] of pairs) {
      const [a, b] = [x, y].sort()
      const { error } = await admin.from('lineage_not_duplicates').delete().eq('node_a', a).eq('node_b', b)
      if (error) return NextResponse.json({ error: 'הביטול נכשל' }, { status: 500 })
    }
    return NextResponse.json({ ok: true })
  }

  if (body.action === 'not-dup') {
    const raw = (body as { nodeIds?: unknown }).nodeIds
    const ids = Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === 'string'))].slice(0, 50) : []
    if (ids.length < 2) return NextResponse.json({ error: 'יש לבחור לפחות שניים' }, { status: 400 })
    const sel = ids.map(id => nodes.find(n => n.id === id))
    if (sel.some(n => !n)) return NextResponse.json({ error: 'אחד הדורות לא נמצא — המסך יתרענן' }, { status: 404 })
    if (new Set(sel.map(n => n!.parent_id)).size !== 1) return NextResponse.json({ error: 'אפשר לסמן רק אחים תחת אותו אב' }, { status: 400 })
    const rows: { node_a: string; node_b: string; created_by: string }[] = []
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const [a, b] = [ids[i], ids[j]].sort()
        rows.push({ node_a: a, node_b: b, created_by: staff.userId })
      }
    // הזוגות שכבר היו שמורים — כדי שהביטול ימחק רק את מה שנוסף עכשיו.
    const before = await loadNotDup(admin)
    const added = rows.filter(r => !before.set.has(`${r.node_a}|${r.node_b}`)).map(r => [r.node_a, r.node_b])
    const { error } = await admin.from('lineage_not_duplicates').upsert(rows, { onConflict: 'node_a,node_b' })
    if (error) return NextResponse.json({ error: 'השמירה נכשלה' }, { status: 500 })
    await logActivity(admin, { userId: staff.userId, action: 'lineage_not_duplicate', entityType: 'lineage_node', entityId: ids[0], details: { nodeIds: ids, source: 'new-tree' } }).catch(() => {})
    return NextResponse.json({ ok: true, added })
  }

  if (body.action === 'approve') {
    const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
    const self = nodes.find(n => n.id === nodeId)
    if (!self) return NextResponse.json({ error: 'האדם לא נמצא בעץ' }, { status: 404 })

    // 🔴 (02.12) "אישור חכם": כפילות על השרשרת כבר לא חוסמת — היא מתאחדת
    // (רמה A לבד, השאר כשסומנו), ואז השרשרת מתאשרת. ראו lib/lineageSmartApprove.
    const accept = Array.isArray(body.acceptMerges) ? body.acceptMerges.filter((x): x is string => typeof x === 'string') : []
    const run = await runSmartApproval(admin, {
      startNodeId: nodeId, userId: staff.userId, isAdmin: staff.role === 'admin', accept, source: 'staff',
    })
    if (!run.ok) return NextResponse.json({ error: run.error ?? 'האישור נכשל', rejected: run.plan.rejected }, { status: 409 })
    if (!run.approved.length && !run.merged) return NextResponse.json({ error: 'האדם כבר מאושר' }, { status: 409 })
    const selfId = run.plan.selfId ?? nodeId
    const ref = await addChainToRefSafe(admin, selfId)
    await logActivity(admin, {
      userId: staff.userId, action: ACTION_APPROVED, entityType: 'lineage_node', entityId: selfId,
      details: {
        batchId: run.batchId, selfId, selfName: self.name, ids: run.approved, count: run.approved.length,
        merged: run.merged, movedFamilies: run.movedFamilies,
        // מפתחות הקובץ שהאצווה הכניסה — הביטול מוחק בדיוק אותם.
        refAdded: ref.added.map(a => a.key), refSkipped: ref.skipped, ...(ref.error ? { refError: ref.error } : {}),
      },
    })
    if (ref.added.length) {
      await logActivity(admin, {
        userId: staff.userId, action: 'lineage_approved_add', entityType: 'lineage_approved_ref',
        details: { mode: 'new_tree_approve', batchId: run.batchId, nodeIds: ref.added.map(a => a.id) },
      })
    }
    releaseDeepReviewInBackground(admin, { userId: staff.userId, source: 'new_tree_approve' })
    return NextResponse.json({
      ok: true, batchId: run.batchId, changed: run.approved.length, ids: run.approved, selfId, merged: run.merged, movedFamilies: run.movedFamilies,
      refAdded: ref.added.length, refSkipped: ref.skipped,
    })
  }

  if (body.action === 'reject') {
    const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
    const self = nodes.find(n => n.id === nodeId)
    if (!self) return NextResponse.json({ error: 'האדם לא נמצא בעץ' }, { status: 404 })
    const reason = cleanRejectReason(body.reason)
    if (!reason) return NextResponse.json({ error: 'חובה לכתוב סיבת דחייה (עד 500 תווים)' }, { status: 400 })

    // 🔴 (02.12) אב משותף מהקובץ המאושר לא נדחה — דחייתו מפילה ענף שלם.
    const blocked = await guardDowngrade(admin, [nodeId], 'rejected', nodes as unknown as GuardNode[])
    if (blocked.length) return NextResponse.json({ error: protectedMessage(blocked), protected: blocked }, { status: 409 })

    // הצומת וכל צאצאיו. דחייה גוברת גם על מאושר, ולכן אין סינון לפי סטטוס.
    const ids = planNewTreeRejection(nodes, nodeId)
    if (!ids.length) return NextResponse.json({ error: 'האדם כבר נדחה' }, { status: 409 })
    const at = new Date().toISOString()
    const patch = {
      status: 'rejected', rejection_reason: reason, rejected_at: at, rejected_by: staff.userId,
      updated_at: at,
    }
    let changed = 0
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data, error } = await admin.from('lineage_nodes').update(patch)
        .in('id', ids.slice(i, i + CHUNK)).select('id')
      if (error) return NextResponse.json({ error: error.message, changed }, { status: 500 })
      changed += data?.length ?? 0
    }

    // כל הנרשמים (מספרי זהות) שמקושרים לצמתים שנדחו: נדחים עם הסיבה. הטריגר במסד
    // שומר שיישארו כך גם כשייכנסו או יירשמו שוב.
    const regs: { id: string; lineage_node_id: string | null; eligibility_status: string | null }[] = []
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { data, error } = await admin.from('beneficiaries').select('id, lineage_node_id, eligibility_status')
        .in('lineage_node_id', ids.slice(i, i + CHUNK))
      if (error) return NextResponse.json({ error: error.message, changed }, { status: 500 })
      regs.push(...((data ?? []) as typeof regs))
    }
    const regIds = registrantsToReject(regs, ids)
    for (let i = 0; i < regIds.length; i += CHUNK) {
      const { error } = await admin.from('beneficiaries').update({
        eligibility_status: 'rejected', rejection_reason: reason, rejected_at: at, rejected_by: staff.userId,
      }).in('id', regIds.slice(i, i + CHUNK))
      if (error) return NextResponse.json({ error: error.message, changed }, { status: 500 })
    }

    invalidateLineageCache()
    await logActivity(admin, {
      userId: staff.userId, action: ACTION_REJECTED, entityType: 'lineage_node', entityId: nodeId,
      details: { selfId: nodeId, selfName: self.name, reason, ids, count: ids.length, registrants: regIds.length },
    })
    // 🔴 (06.12) מייל "לא קיים כזה דור בצאצאי החתם סופר" + הסיבה, ברקע.
    sendLineageRejectedNoticesInBackground(admin, regIds, reason, { userId: staff.userId, source: 'new_tree_reject' })
    releaseDeepReviewInBackground(admin, { userId: staff.userId, source: 'new_tree_reject' })
    return NextResponse.json({ ok: true, changed, ids, registrants: regIds.length })
  }

  // ── "הוסף דור מתחתיו" (קליק ימני) ──
  // דור חדש ומאושר תחת אב מאושר. ⚠️ דורות 2–5 נקבעים בקובץ המאושר בלבד.
  // שם שכבר קיים תחת אותו אב — לא נוצר כפיל: מחזירים את הקיים, והמסך מציע לאשר אותו.
  if (body.action === 'add-child') {
    const parentId = typeof body.parentId === 'string' ? body.parentId : ''
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : ''
    const relation = body.relation === 'חתן' ? 'חתן' : 'בן'
    const parent = nodes.find(n => n.id === parentId)
    if (!parent) return NextResponse.json({ error: 'האב לא נמצא בעץ' }, { status: 404 })
    if (parent.status !== 'verified') return NextResponse.json({ error: 'מוסיפים דור רק מתחת לדור מאושר' }, { status: 409 })
    if (name.length < 2 || name.length > 150) return NextResponse.json({ error: 'שם חובה (2–150 תווים)' }, { status: 400 })
    const generation = parent.generation + 1
    if (generation <= 5) return NextResponse.json({ error: 'דורות 2–5 נקבעים בקובץ המאושר. מוסיפים אותם במסך "המאושרים בעץ"' }, { status: 409 })

    const idKey = lineageIdentityKey(name), cKey = coupleKey(name)
    const twin = nodes.find(n => n.parent_id === parentId && n.status !== 'rejected'
      && ((idKey && lineageIdentityKey(n.name) === idKey) || (cKey && coupleKey(n.name) === cKey)))
    if (twin) return NextResponse.json({ error: 'כבר קיים תחתיו דור בשם הזה', existing: { id: twin.id, name: twin.name, status: twin.status } }, { status: 409 })

    const at = new Date().toISOString()
    const { data, error } = await admin.from('lineage_nodes').insert({
      name, parent_id: parentId, generation, relation, status: 'verified',
      approval_source: 'staff', approved_at: at, approved_by: staff.userId, updated_at: at,
    }).select('id').single()
    if (error || !data) return NextResponse.json({ error: error?.message ?? 'יצירת הדור נכשלה' }, { status: 500 })
    invalidateLineageCache()
    await logActivity(admin, {
      userId: staff.userId, action: 'lineage_node_added', entityType: 'lineage_node', entityId: data.id,
      details: { name, parentId, parentName: parent.name, generation, relation, from: 'new-tree' },
    })
    releaseDeepReviewInBackground(admin, { userId: staff.userId, source: 'new_tree_add_child' })
    return NextResponse.json({ ok: true, id: data.id, generation })
  }

  // ── "מי כתב את השם הזה?" — משפחות לחיבור לדור (הצעה בלבד) ──
  if (body.action === 'candidates') {
    const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
    const target = nodes.find(n => n.id === nodeId)
    if (!target) return NextResponse.json({ error: 'האדם לא נמצא בעץ' }, { status: 404 })
    const bens = await fetchAllRows<CandBen>((f, t) => admin.from('beneficiaries')
      .select('id, full_name, family_name, lineage_node_id, lineage_chain, eligibility_status').order('id').range(f, t))
    if (bens.error) return NextResponse.json({ error: 'שגיאה בטעינת המשפחות' }, { status: 500 })
    return NextResponse.json({ candidates: findConnectCandidates(target, nodes, bens.rows) }, { headers: { 'Cache-Control': 'no-store' } })
  }

  // ── "החזר לממתין" (קליק ימני) ──
  // הדור וכל המאושרים שמתחתיו (אין מאושר מתחת לממתין). דור שנדחה — חוזר עם הענף
  // שנדחה איתו, והנרשמים שנפסלו באותה דחייה (אותה סיבה) חוזרים לממתין.
  if (body.action === 'pending') {
    const nodeId = typeof body.nodeId === 'string' ? body.nodeId : ''
    const self = nodes.find(n => n.id === nodeId)
    if (!self) return NextResponse.json({ error: 'האדם לא נמצא בעץ' }, { status: 404 })
    const ids = planNewTreePending(nodes, nodeId)
    if (!ids.length) return NextResponse.json({ error: 'כבר ממתין' }, { status: 409 })

    // 🔴 (02.12) אב משותף מהקובץ המאושר לא יורד לממתין — זה מנתק ענף שלם מהבורר.
    const guard = await guardDowngrade(admin, ids, 'pending', nodes as unknown as GuardNode[])
    const skip = new Set(guard.filter(k => k.reason !== 'verified_below').map(k => k.id))
    if (skip.has(nodeId)) return NextResponse.json({ error: protectedMessage(guard), protected: guard }, { status: 409 })
    const todo = ids.filter(id => !skip.has(id))

    const wasRejected = self.status === 'rejected'
    const reason = self.rejection_reason ?? null
    const at = new Date().toISOString()
    let changed = 0
    for (let i = 0; i < todo.length; i += CHUNK) {
      const { data, error } = await admin.from('lineage_nodes').update({
        status: 'pending', approval_source: null, approved_at: null, approved_by: null, approval_note: null,
        rejection_reason: null, rejected_at: null, rejected_by: null, updated_at: at,
      }).in('id', todo.slice(i, i + CHUNK)).select('id')
      if (error) return NextResponse.json({ error: error.message, changed }, { status: 500 })
      changed += data?.length ?? 0
    }

    let registrants = 0
    if (wasRejected) {
      for (let i = 0; i < todo.length; i += CHUNK) {
        let q = admin.from('beneficiaries').update({ eligibility_status: 'pending', rejection_reason: null, rejected_at: null, rejected_by: null })
          .in('lineage_node_id', todo.slice(i, i + CHUNK)).eq('eligibility_status', 'rejected')
        q = reason ? q.eq('rejection_reason', reason) : q.is('rejection_reason', null)
        const { data, error } = await q.select('id')
        if (error) console.error('[new-tree pending] registrants:', error.message)
        registrants += data?.length ?? 0
      }
    }
    invalidateLineageCache()
    await logActivity(admin, {
      userId: staff.userId, action: ACTION_PENDING, entityType: 'lineage_node', entityId: nodeId,
      details: { selfId: nodeId, selfName: self.name, ids: todo, count: changed, wasRejected, registrants, keptProtected: [...skip] },
    })
    releaseDeepReviewInBackground(admin, { userId: staff.userId, source: 'new_tree_pending' })
    return NextResponse.json({ ok: true, changed, ids: todo, registrants, keptProtected: skip.size })
  }

  if (body.action === 'undo') {
    const batchId = typeof body.batchId === 'string' ? body.batchId : ''
    if (!batchId) return NextResponse.json({ error: 'חסר מזהה אישור' }, { status: 400 })
    const check = checkUndo(nodes, batchId, new Date(), staff.role === 'admin')
    // אצווה שכולה איחודים (כל השרשרת כבר הייתה מאושרת) — אין צמתים להחזיר, רק איחודים.
    if (!check.ok && check.reason === 'gone') {
      const restored = await undoSmartMerges(admin, batchId)
      if (!restored) return NextResponse.json({ error: check.error, reason: check.reason }, { status: 409 })
      const refUndo = await removeBatchRefs(admin, batchId)
      await logActivity(admin, {
        userId: staff.userId, action: ACTION_UNDONE, entityType: 'lineage_node', entityId: null,
        details: { batchId, ids: [], count: 0, unmerged: restored, refRemoved: refUndo.removed, refKept: refUndo.kept },
      })
      releaseDeepReviewInBackground(admin, { userId: staff.userId, source: 'new_tree_undo' })
      return NextResponse.json({ ok: true, changed: 0, unmerged: restored })
    }
    if (!check.ok) return NextResponse.json({ error: check.error, reason: check.reason }, { status: 409 })

    // 🔴 (06.12) קודם מורידים מהקובץ את מה שהאצווה הכניסה — אחרת השומר שלמטה היה
    // רואה אותם "בקובץ המאושר" ומסרב להחזיר אותם לממתין. שורה שכבר נתלו תחתיה
    // ילדים מאישור אחר נשארת (כמו בביטול במסך "המאושרים בעץ").
    const refUndo = await removeBatchRefs(admin, batchId)

    // 🔴 (02.12) ביטול אצווה אינו מוריד אב מהקובץ המאושר שנכלל בה — הוא נשאר
    // מאושר, ושאר האצווה מתבטלת כרגיל.
    const keep = await guardDowngrade(admin, check.ids, 'pending', nodes as unknown as GuardNode[])
    if (keep.length) {
      const skip = new Set(keep.filter(k => k.reason !== 'verified_below').map(k => k.id))
      check.ids = check.ids.filter(id => !skip.has(id))
      if (!check.ids.length) return NextResponse.json({ error: protectedMessage(keep), protected: keep }, { status: 409 })
    }

    const at = new Date().toISOString()
    let changed = 0
    for (let i = 0; i < check.ids.length; i += CHUNK) {
      const { data, error } = await admin.from('lineage_nodes').update({
        status: 'pending', approval_source: null, approved_at: null, approved_by: null, approval_note: null, updated_at: at,
      }).in('id', check.ids.slice(i, i + CHUNK)).select('id')
      if (error) return NextResponse.json({ error: error.message, changed }, { status: 500 })
      changed += data?.length ?? 0
    }
    // והאיחודים של אותה אצווה חוזרים למקומם (אם היו).
    const unmerged = await undoSmartMerges(admin, batchId)
    invalidateLineageCache()
    await logActivity(admin, {
      userId: staff.userId, action: ACTION_UNDONE, entityType: 'lineage_node', entityId: check.ids[0],
      details: { batchId, ids: check.ids, count: changed, unmerged, refRemoved: refUndo.removed, refKept: refUndo.kept },
    })
    releaseDeepReviewInBackground(admin, { userId: staff.userId, source: 'new_tree_undo' })
    return NextResponse.json({ ok: true, changed, unmerged, refRemoved: refUndo.removed.length })
  }

  return NextResponse.json({ error: 'פעולה לא מוכרת' }, { status: 400 })
}
