import { NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { logActivity } from '@/lib/activityLog'
import { buildSourceVerify, type VerifyBen, type VerifyNode } from '@/lib/lineageSourceVerify'
import { isDecision, type DecisionRow } from '@/lib/lineageSourceDecisions'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// לשונית "אימות מול הספרים" — הדוח מחושב מהמסד בכל טעינה (lib/lineageSourceVerify).
//
// ⚠️ GET קריאה בלבד. POST/DELETE שומרים הכרעה על *שם* בטבלת
// lineage_source_decisions ואינם משנים סטטוס של צומת או של משפחה.
// ⚠️ כשהטבלה עוד לא הוקמה (המיגרציה לא הורצה) הדוח עדיין מוצג, עם
// decisionsReady=false, ושמירת הכרעה מחזירה הודעה ברורה ולא 500 סתום.
// ⚠️ הרשאה: כמו שאר מסכי הבקרה של העץ — עריכה בעץ הדורות.
// ─────────────────────────────────────────────────────────────────────────────

const TABLE = 'lineage_source_decisions'
const NOT_READY = 'טבלת ההכרעות עוד לא הוקמה במסד. יש להריץ את המיגרציה 20261229_lineage_source_decisions.'
const missingTable = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|could not find the table/i.test(e.message ?? ''))

export async function GET() {
  const auth = await requirePermission('lineage', 'edit')
  if (!auth) return forbidden()
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const [nodes, bens, dec] = await Promise.all([
    fetchAllRows<VerifyNode>((f, t) => admin.from('lineage_nodes').select('id, name, parent_id, generation, status').order('id').range(f, t)),
    fetchAllRows<VerifyBen>((f, t) => admin.from('beneficiaries').select('lineage_node_id, eligibility_status').order('id').range(f, t)),
    admin.from(TABLE).select('key, parent_person_id, label, decision, note, families_at_decision, decided_at'),
  ])
  if (nodes.error || bens.error) return NextResponse.json({ error: 'שגיאה בטעינת הנתונים' }, { status: 500 })
  const decisionsReady = !dec.error
  if (dec.error && !missingTable(dec.error)) return NextResponse.json({ error: 'שגיאה בטעינת ההכרעות' }, { status: 500 })

  return NextResponse.json({
    report: buildSourceVerify(nodes.rows, bens.rows),
    decisions: (dec.data ?? []) as DecisionRow[],
    decisionsReady,
  })
}

export async function POST(request: Request) {
  const auth = await requirePermission('lineage', 'edit')
  if (!auth) return forbidden()
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  const key = typeof body?.key === 'string' ? body.key : ''
  const parent = typeof body?.parentPersonId === 'string' ? body.parentPersonId : ''
  const label = typeof body?.label === 'string' ? body.label.slice(0, 300) : ''
  const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 1000) : null
  const families = Number.isFinite(Number(body?.families)) ? Math.max(0, Math.trunc(Number(body?.families))) : 0
  // 🔴 המפתח חייב להתחיל במזהה ההורה: כך שורה אינה יכולה להירשם על הורה אחר.
  if (!key || !parent || !label || !key.startsWith(`${parent}|`) || !isDecision(body?.decision)) {
    return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  }
  const row = { key, parent_person_id: parent, label, decision: body.decision, note, families_at_decision: families, decided_by: auth.userId, decided_at: new Date().toISOString() }
  const { error } = await admin.from(TABLE).upsert(row, { onConflict: 'key' })
  if (error) return NextResponse.json({ error: missingTable(error) ? NOT_READY : 'שמירת ההכרעה נכשלה' }, { status: missingTable(error) ? 409 : 500 })

  await logActivity(admin, { userId: auth.userId, action: 'lineage_source_decision', entityType: 'lineage_source', entityId: null, details: { key, label, decision: body.decision, families, note } })
  return NextResponse.json({ ok: true, row })
}

export async function DELETE(request: Request) {
  const auth = await requirePermission('lineage', 'edit')
  if (!auth) return forbidden()
  const admin = getServiceClient()
  if (!admin) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })

  const key = new URL(request.url).searchParams.get('key') ?? ''
  if (!key) return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 })
  const { error } = await admin.from(TABLE).delete().eq('key', key)
  if (error) return NextResponse.json({ error: missingTable(error) ? NOT_READY : 'ביטול ההכרעה נכשל' }, { status: missingTable(error) ? 409 : 500 })

  await logActivity(admin, { userId: auth.userId, action: 'lineage_source_decision_undo', entityType: 'lineage_source', entityId: null, details: { key } })
  return NextResponse.json({ ok: true })
}
