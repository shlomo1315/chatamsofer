import { NextResponse, type NextRequest } from 'next/server'
import { verifyCronSecret, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { pickRejectNoticeTargets, sendLineageRejectedNotices, REJECT_NOTICE_ACTION, type NoticeBen } from '@/lib/lineageRejectNotice'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// ─────────────────────────────────────────────────────────────────────────────
// שליחה חד-פעמית למפרע (06.12, באישור שלמה): מייל "לא קיים כזה דור בצאצאי החתם
// סופר" לכל משפחה שכבר נדחתה דרך העץ — כרטסת נדחית שמשויכת לצומת נדחה. הסיבה:
// מה שנכתב בכרטסת, ובהיעדרה הסיבה של הצומת.
//
// POST עם Authorization: Bearer <CRON_SECRET>. ברירת המחדל: בדיקה יבשה.
// ?apply=1&limit=80 — שולח עד limit משפחות. חוזר בבטחה: מי שכבר קיבל מדולג.
// ─────────────────────────────────────────────────────────────────────────────

type Ben = NoticeBen & { lineage_node_id: string | null; rejection_reason: string | null }

export async function POST(request: NextRequest) {
  if (!verifyCronSecret(request)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ error: 'no db' }, { status: 500 })
  const sp = new URL(request.url).searchParams
  const apply = sp.get('apply') === '1'
  const limit = Math.min(Math.max(Number(sp.get('limit') ?? 80) || 80, 1), 200)

  const [nodes, bens, sent] = await Promise.all([
    fetchAllRows<{ id: string; rejection_reason: string | null }>((f, t) =>
      db.from('lineage_nodes').select('id, rejection_reason').eq('status', 'rejected').order('id').range(f, t)),
    fetchAllRows<Ben>((f, t) => db.from('beneficiaries')
      .select('id, email, eligibility_status, full_name, family_name, spouse_name, marital_status, lineage_node_id, rejection_reason')
      .eq('eligibility_status', 'rejected').order('id').range(f, t)),
    fetchAllRows<{ entity_id: string | null }>((f, t) =>
      db.from('activity_log').select('entity_id').eq('action', REJECT_NOTICE_ACTION).order('id').range(f, t)),
  ])
  if (nodes.error || bens.error || sent.error) return NextResponse.json({ error: 'load failed' }, { status: 500 })

  const nodeReason = new Map(nodes.rows.map(n => [n.id, n.rejection_reason]))
  const viaTree = bens.rows.filter(b => b.lineage_node_id && nodeReason.has(b.lineage_node_id))
  const already = new Set(sent.rows.map(r => r.entity_id).filter((x): x is string => !!x))
  const plan = pickRejectNoticeTargets(viaTree, already)
  const reasonOf = (id: string) => {
    const b = viaTree.find(x => x.id === id)!
    return (b.rejection_reason ?? '').trim() || (nodeReason.get(b.lineage_node_id!) ?? '').trim()
  }
  const skippedBy: Record<string, number> = {}
  for (const s of plan.skipped) skippedBy[s.reason] = (skippedBy[s.reason] ?? 0) + 1
  const summary = { apply, rejectedViaTree: viaTree.length, toSend: plan.send.length, skippedBy }
  if (!apply) return NextResponse.json(summary)

  // סיבה אחת לכל קבוצה (sendLineageRejectedNotices מקבל סיבה אחת).
  const batch = plan.send.slice(0, limit)
  const groups = new Map<string, string[]>()
  for (const t of batch) { const r = reasonOf(t.id); groups.set(r, [...(groups.get(r) ?? []), t.id]) }
  let ok = 0, failed = 0
  for (const [reason, ids] of groups) {
    const r = await sendLineageRejectedNotices(db, ids, reason, { userId: null, source: 'retro_backfill' })
    ok += r.sent; failed += r.failed
  }
  return NextResponse.json({ ...summary, attempted: batch.length, sent: ok, failed, remaining: plan.send.length - batch.length })
}
