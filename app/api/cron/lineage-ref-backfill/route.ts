import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { invalidateApprovedRef } from '@/lib/lineageApprovedRef'
import { invalidateLineageCache } from '@/lib/lineageSync'
import { logActivity } from '@/lib/activityLog'
import { autoReleaseDeepReview } from '@/lib/deepReviewAutoRelease'
import { ACTION_APPROVED } from '@/lib/lineageNewTree'
import {
  approveRefNodes, bumpApprovedTreeCache, loadApprovedTreeData, planApprovedRefInsert,
  REF_MAX_GENERATION, REF_MIN_GENERATION,
} from '@/lib/lineageApprovedRefInsert'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// השלמה חד-פעמית (06.12): דורות 2–5 שאושרו בעץ החדש לפני שהאישור הכניס אותם
// לקובץ המאושר. הכלל זהה לאישור בעץ (lib/lineageApprovedRefInsert): אב לפני ילד,
// ילד רק כשאביו בקובץ. אחר כך שחרור אחד מבדיקה מעמיקה.
//
// POST עם Authorization: Bearer <CRON_SECRET>. ברירת המחדל: בדיקה יבשה.
// ?apply=1 — כותב. חוזר בבטחה: מי שכבר בקובץ מדולג.
// ─────────────────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const apply = new URL(request.url).searchParams.get('apply') === '1'

  const { nodes, refs, tree } = await loadApprovedTreeData(db)
  // מי שאושר בעץ החדש: approval_source='staff', או מופיע ביומן אישורי העץ החדש.
  const log = await fetchAllRows<{ details: { ids?: unknown } | null }>((f, t) =>
    db.from('activity_log').select('details').eq('action', ACTION_APPROVED).order('created_at').range(f, t))
  if (log.error) return NextResponse.json({ error: 'activity_log' }, { status: 500 })
  const fromLog = new Set<string>()
  for (const r of log.rows) for (const id of Array.isArray(r.details?.ids) ? r.details!.ids as unknown[] : []) if (typeof id === 'string') fromLog.add(id)
  const src = await fetchAllRows<{ id: string; approval_source: string | null }>((f, t) =>
    db.from('lineage_nodes').select('id, approval_source').eq('status', 'verified')
      .gte('generation', REF_MIN_GENERATION).lte('generation', REF_MAX_GENERATION).order('id').range(f, t))
  if (src.error) return NextResponse.json({ error: 'nodes' }, { status: 500 })
  const staffIds = new Set(src.rows.filter(r => r.approval_source === 'staff').map(r => r.id))

  const okIds = new Set(tree.filter(n => n.ok).map(n => n.id))
  const candidates = nodes.filter(n => n.status === 'verified' && n.generation >= REF_MIN_GENERATION && n.generation <= REF_MAX_GENERATION
    && (staffIds.has(n.id) || fromLog.has(n.id)) && !okIds.has(n.id)).map(n => n.id)

  const name = new Map(nodes.map(n => [n.id, `${n.name} (דור ${n.generation})`]))
  const plan = planApprovedRefInsert(candidates, tree, refs)
  const summary = {
    apply, candidates: candidates.length, toAdd: plan.approved.length,
    added: plan.approved.map(a => ({ id: a.id, name: name.get(a.id) })),
    skipped: plan.skipped.map(s => ({ ...s, name: name.get(s.id) })),
  }
  if (!apply) return NextResponse.json(summary)

  const res = await approveRefNodes(db, candidates, tree, refs)
  invalidateApprovedRef(); invalidateLineageCache(); bumpApprovedTreeCache()
  if (res.approved.length) {
    await logActivity(db, {
      userId: null, action: 'lineage_approved_add', entityType: 'lineage_approved_ref',
      details: { mode: 'new_tree_backfill', nodeIds: res.approved.map(a => a.id) },
    })
  }
  const release = await autoReleaseDeepReview(db, { userId: null, source: 'new_tree_ref_backfill' })
  return NextResponse.json({ ...summary, written: res.approved.length, released: release.released, releaseFailed: release.failed })
}
