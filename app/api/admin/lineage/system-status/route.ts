import { NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { buildApprovedRefTree } from '@/lib/lineageApprovedRef'
import type { GapNode } from '@/lib/deepReviewGaps'
import { planRefHeal } from '@/lib/lineageRefHeal'
import { buildLineageSystemStatus, type StatusBen, type InviteRow, type FixNoteRow } from '@/lib/lineageSystemStatus'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// מסך "מצב סדר הדורות" (app/admin/lineage/system-status) — המספרים של מסמך
// ההסבר מ-29.11, מחושבים מהמסד בכל טעינה. ראו lib/lineageSystemStatus.ts.
//
// ⚠️ קריאה בלבד: לא משנה סטטוס ולא שולח מיילים.
// ⚠️ הקובץ המאושר נטען ישירות (כמו deep-review-gaps): כשל בטעינה = 500, לא "אין תקלות".
// ⚠️ הרשאה: כמו דוח הפערים — מנהל, או עריכה בעץ הדורות.
// ─────────────────────────────────────────────────────────────────────────────

type RefRow = { key: string; name: string; generation: number; parent_key: string | null }

const CHUNK = 150

export async function GET() {
  const auth = await requirePermission('lineage', 'edit')
  if (!auth) return forbidden()
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const [ref, nodes, bens, invites, fixNotes] = await Promise.all([
    fetchAllRows<RefRow>((f, t) => admin.from('lineage_approved_ref').select('key, name, generation, parent_key').range(f, t)),
    fetchAllRows<GapNode>((f, t) => admin.from('lineage_nodes').select('id, name, parent_id, generation, status').range(f, t)),
    fetchAllRows<StatusBen>((f, t) => admin.from('beneficiaries')
      .select('id, id_number, full_name, spouse_name, family_name, eligibility_status, deep_review_reason, lineage_node_id, lineage_chain, lineage_manual, registration_source, created_at')
      .order('created_at', { ascending: true }).range(f, t)),
    fetchAllRows<InviteRow>((f, t) => admin.from('lineage_share_invites').select('beneficiary_id, last_used_at').eq('mode', 'order').range(f, t)),
    fetchAllRows<FixNoteRow>((f, t) => admin.from('lineage_review_suggestions').select('beneficiary_id')
      .eq('kind', 'note').eq('payload->>source', 'lineage_link_editor').range(f, t)),
  ])
  const loadError = ref.error || nodes.error || bens.error || invites.error || fixNotes.error
  if (loadError) return NextResponse.json({ error: 'שגיאה בטעינת הנתונים' }, { status: 500 })
  if (!ref.rows.length) return NextResponse.json({ error: 'הקובץ המאושר ריק — אין מול מה לבדוק' }, { status: 500 })

  const status = buildLineageSystemStatus({
    bens: bens.rows,
    nodes: nodes.rows,
    approved: buildApprovedRefTree(ref.rows),
    invites: invites.rows,
    fixNotes: fixNotes.rows,
  })

  // "עבר לממתין": המעבר האחרון לממתין ביומן הפעולות, לתיקים שבממתין בלבד.
  const pendingIds = status.rows.filter(r => r.status === 'pending').map(r => r.id)
  const movedAt: Record<string, string> = {}
  for (let i = 0; i < pendingIds.length; i += CHUNK) {
    const { data, error } = await admin.from('activity_log').select('entity_id, created_at')
      .in('entity_id', pendingIds.slice(i, i + CHUNK))
      .eq('details->after->>eligibility_status', 'pending')
      .order('created_at', { ascending: false })
    if (error) return NextResponse.json({ error: 'שגיאה בטעינת יומן הפעולות' }, { status: 500 })
    for (const r of (data ?? []) as { entity_id: string; created_at: string }[]) {
      if (!movedAt[r.entity_id]) movedAt[r.entity_id] = r.created_at
    }
  }

  // 🔴 (02.12) שלמות הענף המאושר: צומת מאושר שאחד מאבותיו אינו מאושר אינו
  // נגיש בבורר. הכתב סופר נותק כך עם 220 צאצאים מאושרים ואיש לא ראה.
  const approvedTree = buildApprovedRefTree(ref.rows)
  const guardNodes = nodes.rows.map(n => ({ ...n, status: n.status ?? null }))
  const toHeal = planRefHeal(guardNodes, approvedTree).map(s => ({ id: s.id, name: s.name, generation: s.generation, status: s.from }))
  const byId = new Map(guardNodes.map(n => [n.id, n]))
  const cutCount = new Map<string, number>()
  let cutOff = 0
  for (const n of guardNodes) {
    if (n.status !== 'verified') continue
    for (let p = n.parent_id ? byId.get(n.parent_id) : undefined; p; p = p.parent_id ? byId.get(p.parent_id) : undefined) {
      if (p.status !== 'verified') { cutOff++; cutCount.set(p.id, (cutCount.get(p.id) ?? 0) + 1); break }
    }
  }
  const breaks = [...cutCount].sort((a, b) => b[1] - a[1]).slice(0, 20)
    .map(([id, count]) => ({ id, name: byId.get(id)?.name ?? id, generation: byId.get(id)?.generation ?? null, status: byId.get(id)?.status ?? null, count }))
  const treeIntegrity = { cutOff, breaks, toHeal }

  return NextResponse.json(
    { ...status, movedAt, treeIntegrity, generatedAt: new Date().toISOString() },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
