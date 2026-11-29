// טעינת כל מה שצריך כדי להסביר תיק אחד: הכרטסת, הקובץ המאושר, המסלול בעץ,
// התשובות מקישור התיקון והקישור האחרון. משותף ל"מה התקלה"
// (app/api/admin/beneficiaries/[id]/lineage-fault) ול"בדוק מצב תיקון"
// (app/api/admin/lineage-fix-status). קריאה בלבד.
// ⚠️ הקובץ המאושר נטען ישירות: כשל בטעינה מחזיר שגיאה ולא "תקין" שקרי.
// 🔴 service client: ב-lineage_approved_ref ו-lineage_nodes יש RLS.
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { buildApprovedRefTree, type ApprovedRefTreeLookup } from './lineageApprovedRef'
import { explainLineageFault, type FaultExplanation } from './lineageFaultExplain'
import type { GapBen, GapNode } from './deepReviewGaps'

type RefRow = { key: string; name: string; generation: number; parent_key: string | null }
const MAX_DEPTH = 40

export type FaultBen = GapBen & {
  deep_review_reason: string | null
  email?: string | null
  marital_status?: string | null
}

export type FaultSuggestion = {
  created_at: string
  status: string | null
  token: string | null
  root_node_id: string | null
  reviewer_name: string | null
  payload: { source?: string } | null
}

export type FaultFamily = { id_number: string | null; name: string | null; status: string | null; deep_review_reason: string | null }

export type FaultLoad =
  | { ok: false; status: number; error: string }
  | {
    ok: true
    ben: FaultBen
    refRows: RefRow[]
    approved: ApprovedRefTreeLookup
    /** רק תשובות מקישור התיקון, לא הערות צוות. */
    suggestions: FaultSuggestion[]
    family: FaultFamily
    explanation: FaultExplanation
  }

export async function loadLineageFault(db: SupabaseClient, id: string): Promise<FaultLoad> {
  const [benRes, ref, sugRes, invRes] = await Promise.all([
    db.from('beneficiaries')
      .select('id, id_number, full_name, spouse_name, family_name, marital_status, email, eligibility_status, deep_review_reason, lineage_node_id, lineage_chain, lineage_manual')
      .eq('id', id).maybeSingle(),
    fetchAllRows<RefRow>((f, t) => db.from('lineage_approved_ref').select('key, name, generation, parent_key').range(f, t)),
    db.from('lineage_review_suggestions')
      .select('created_at, status, token, root_node_id, reviewer_name, payload')
      .eq('beneficiary_id', id).eq('kind', 'note')
      .order('created_at', { ascending: false }).limit(10),
    db.from('lineage_share_invites')
      .select('created_at, last_used_at, expires_at, revoked_at')
      .eq('beneficiary_id', id).eq('mode', 'order')
      .order('created_at', { ascending: false }).limit(1),
  ])
  if (benRes.error || ref.error) return { ok: false, status: 500, error: 'טעינה נכשלה' }
  const ben = benRes.data as FaultBen | null
  if (!ben) return { ok: false, status: 404, error: 'התיק לא נמצא' }
  if (!ref.rows.length) return { ok: false, status: 500, error: 'הקובץ המאושר ריק — אין מול מה לבדוק' }

  // רק המסלול של המשפחה, מהעוגן עד השורש — לא כל העץ
  const byId = new Map<string, GapNode>()
  let cur = ben.lineage_node_id
  for (let i = 0; cur && i < MAX_DEPTH && !byId.has(cur); i++) {
    const { data, error } = await db.from('lineage_nodes').select('id, name, parent_id, generation, status').eq('id', cur).maybeSingle()
    if (error) return { ok: false, status: 500, error: 'טעינת העץ נכשלה' }
    if (!data) break
    byId.set(data.id, data as GapNode)
    cur = (data as GapNode).parent_id
  }

  const suggestions = ((sugRes.data ?? []) as FaultSuggestion[]).filter(s => s.payload?.source === 'lineage_link_editor')
  const approved = buildApprovedRefTree(ref.rows)
  const explanation = explainLineageFault({
    ben, byId, refRows: ref.rows, approved, suggestions, invite: (invRes.data ?? [])[0] ?? null,
  })
  return {
    ok: true, ben, refRows: ref.rows, approved, suggestions, explanation,
    family: { id_number: ben.id_number, name: ben.family_name || ben.full_name, status: ben.eligibility_status, deep_review_reason: ben.deep_review_reason },
  }
}
