// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (Shlomo): "Anyone up to generation 5 who is not approved should be
// rejected." The Ktav Sofer had 57 children in the tree while the approved file
// lists 10 — the extra nodes were created from what families typed in.
//
// Two operations, one plan:
//   1. Nodes in generations 2–5 that are not in the approved file (name + generation
//      + parent, the same check as the colouring and the picker) → rejected.
//   2. Every open family (pending / review / deep_review) whose path in the tree
//      passes through such a node → rejected with the reason "סדר הדורות אינו תקין"
//      (lib/outOfRefReason), which allows the family to fix it itself, + an email
//      with a link to fix it. Not deep review.
//
// ⚠️ A node marked approved (verified) that is not in the file is not touched here
//    and does not trigger a rejection: that is an explicit admin decision (4 on 15.12, waiting for Shlomo).
// ⚠️ Exceptions (is_special) are not touched, and neither are nodes with an exception below them.
// ⚠️ approved / docs_pending / docs_returned / rejected — not touched (only open ones).
// ⚠️ Loading the file failed → getApprovedRefTree returns a permissive checker
//    (everything "in the file") ⇒ an empty plan. There is also an explicit check
//    below: an empty file = stop.
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { buildApprovedRefTree } from './lineageApprovedRef'
import { EARLY_DEPTH } from './lineageDeviation'
import { logActivity } from './activityLog'
import { loadBenForLink, sendLineageFixLink } from './lineageInquiry'
import { OUT_OF_REF_PREFIX, isOutOfRefReason, outOfRefReason } from './outOfRefReason'

export const OUT_OF_REF_OPEN_STATUSES = ['pending', 'review', 'deep_review'] as const
export const OUT_OF_REF_ACTION = 'out_of_ref_rejected'
/**
 * 🔴 The text the family sees on the rejected screen in the personal area. It is also the node's reason:
 * the trigger beneficiary_keep_rejected (20261201) copies the node's rejection_reason to
 * every family linked directly to it — so it must be written for the family.
 */
export const OUT_OF_REF_FAMILY_TEXT = 'רישום סדר הדורות שלכם אינו תקין, ועליכם לתקן אותו מחדש דרך הקישור שנשלח אליכם במייל. כל עוד סדר הדורות לא יתוקן, לא תוכלו להיכנס למערכת ולקבל הטבות.'
export const OUT_OF_REF_NODE_REASON = OUT_OF_REF_FAMILY_TEXT

export interface OorNode { id: string; name: string; parent_id: string | null; generation: number; status: string | null }
export interface OorBen {
  id: string; id_number: string | null; full_name: string | null; family_name: string | null
  eligibility_status: string | null; lineage_node_id: string | null; is_special?: boolean | null; email?: string | null
}
type InRef = (name: string, generation: number, parentName: string | null) => boolean

export interface OorPlan {
  nodes: (OorNode & { familiesBelow: number })[]
  families: (OorBen & { generation: number; nodeName: string; reason: string })[]
  skippedSpecialNodes: OorNode[]
}

/** force — ids of nodes that Shlomo decided to reject even though they are marked approved (an explicit decision, 15.12). */
export function planOutOfRef(nodes: OorNode[], bens: OorBen[], inRef: InRef, force: ReadonlySet<string> = new Set()): OorPlan {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const parentName = (n: OorNode) => (n.parent_id ? byId.get(n.parent_id)?.name ?? null : null)
  const out = (n: OorNode) =>
    n.generation >= 2 && n.generation <= EARLY_DEPTH
    && (force.has(n.id) || (n.status !== 'verified' && !inRef(n.name, n.generation, parentName(n))))

  // The topmost faulty node on a node's path (null = the whole path is valid).
  const firstOut = new Map<string, OorNode | null>()
  const pathOut = (id: string): OorNode | null => {
    if (firstOut.has(id)) return firstOut.get(id)!
    const chain: OorNode[] = []
    const seen = new Set<string>()
    let cur = byId.get(id)
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); chain.push(cur); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined }
    let top: OorNode | null = null
    for (const n of chain) if (out(n)) top = n   // the last one in the climb = the highest
    firstOut.set(id, top)
    return top
  }

  // A node with an exception below it is not rejected.
  const specialUnder = new Set<string>()
  for (const b of bens) {
    if (!b.is_special || !b.lineage_node_id) continue
    let cur = byId.get(b.lineage_node_id)
    const seen = new Set<string>()
    while (cur && !seen.has(cur.id)) { seen.add(cur.id); specialUnder.add(cur.id); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined }
  }

  const open = new Set<string>(OUT_OF_REF_OPEN_STATUSES)
  const families: OorPlan['families'] = []
  const below = new Map<string, number>()
  for (const b of bens) {
    if (!b.lineage_node_id || b.is_special || !open.has(String(b.eligibility_status ?? ''))) continue
    const top = pathOut(b.lineage_node_id)
    if (!top) continue
    families.push({ ...b, generation: top.generation, nodeName: top.name, reason: outOfRefReason(top.generation, top.name) })
    below.set(top.id, (below.get(top.id) ?? 0) + 1)
  }

  const candidates = nodes.filter(n => out(n) && n.status !== 'rejected')
  return {
    nodes: candidates.filter(n => !specialUnder.has(n.id)).map(n => ({ ...n, familiesBelow: below.get(n.id) ?? 0 })),
    families,
    skippedSpecialNodes: candidates.filter(n => specialUnder.has(n.id)),
  }
}

async function load(db: SupabaseClient) {
  const [nodes, bens, ref] = await Promise.all([
    fetchAllRows<OorNode>((f, t) => db.from('lineage_nodes').select('id, name, parent_id, generation, status').order('id').range(f, t)),
    fetchAllRows<OorBen>((f, t) => db.from('beneficiaries')
      .select('id, id_number, full_name, family_name, eligibility_status, lineage_node_id, is_special, email')
      .order('id').range(f, t)),
    db.from('lineage_approved_ref').select('key, name, generation, parent_key'),
  ])
  // 🔴 A partial tree / a missing file = wrong decisions. Do not touch anything.
  if (nodes.error || bens.error) throw new Error(`טעינה נכשלה: ${nodes.error ?? bens.error}`)
  if (ref.error || !Array.isArray(ref.data) || ref.data.length < 100) throw new Error('הקובץ המאושר לא נטען — עוצרים')
  return { nodes: nodes.rows, bens: bens.rows, inRef: buildApprovedRefTree(ref.data as never) }
}

export interface OorRunResult {
  apply: boolean
  nodes: { total: number; byGeneration: Record<string, number>; list: { id: string; generation: number; name: string; status: string | null; familiesBelow: number }[] }
  families: { total: number; byStatus: Record<string, number>; noEmail: number; list: { tz: string | null; name: string; status: string | null; generation: number; nodeName: string }[] }
  skippedSpecialNodes: { id: string; generation: number; name: string }[]
  applied?: { nodesRejected: number; familiesRejected: number; failed: number; mailsSent: number; mailsFailed: number; mailSkipped: number }
}

const validEmail = (s: string | null | undefined) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((s ?? '').trim())
const count = <T>(xs: T[], k: (x: T) => string) => xs.reduce<Record<string, number>>((a, x) => { a[k(x)] = (a[k(x)] ?? 0) + 1; return a }, {})

export async function runOutOfRef(db: SupabaseClient, opts: { apply: boolean; userId?: string | null; force?: string[] }): Promise<OorRunResult> {
  const { nodes, bens, inRef } = await load(db)
  const force = new Set(opts.force ?? [])
  const plan = planOutOfRef(nodes, bens, inRef, force)
  const res: OorRunResult = {
    apply: opts.apply,
    nodes: {
      total: plan.nodes.length,
      byGeneration: count(plan.nodes, n => `דור ${n.generation}`),
      list: plan.nodes.map(n => ({ id: n.id, generation: n.generation, name: n.name, status: n.status, familiesBelow: n.familiesBelow })),
    },
    families: {
      total: plan.families.length,
      byStatus: count(plan.families, f => String(f.eligibility_status)),
      noEmail: plan.families.filter(f => !validEmail(f.email)).length,
      list: plan.families.map(f => ({ tz: f.id_number, name: [f.family_name, f.full_name].filter(Boolean).join(' '), status: f.eligibility_status, generation: f.generation, nodeName: f.nodeName })),
    },
    skippedSpecialNodes: plan.skippedSpecialNodes.map(n => ({ id: n.id, generation: n.generation, name: n.name })),
  }
  if (!opts.apply) return res

  const now = new Date().toISOString()
  let nodesRejected = 0, familiesRejected = 0, failed = 0, mailsSent = 0, mailsFailed = 0, mailSkipped = 0

  for (const n of plan.nodes) {
    let q = db.from('lineage_nodes')
      .update({ status: 'rejected', rejection_reason: OUT_OF_REF_NODE_REASON, rejected_at: now, rejected_by: opts.userId ?? null, updated_at: now })
      .eq('id', n.id)
    if (!force.has(n.id)) q = q.neq('status', 'verified')
    const { data, error } = await q.select('id')
    if (error) { failed++; continue }
    if (data?.length) nodesRejected++
  }

  for (const f of plan.families) {
    const { data, error } = await db.from('beneficiaries')
      .update({ eligibility_status: 'rejected', deep_review_reason: f.reason, rejection_reason: OUT_OF_REF_FAMILY_TEXT, updated_at: now })
      .eq('id', f.id).eq('eligibility_status', String(f.eligibility_status))
      .select('id')
    if (error) { failed++; continue }
    if (!data?.length) continue   // the status changed in the meantime
    familiesRejected++
    await logActivity(db, {
      userId: opts.userId ?? null, action: OUT_OF_REF_ACTION, entityType: 'beneficiary', entityId: f.id,
      details: { prevStatus: f.eligibility_status, generation: f.generation, node: f.nodeName },
    })
    if (!validEmail(f.email)) { mailSkipped++; continue }
    const ben = await loadBenForLink(db, f.id)
    // 🔴 Everyone gets an email now, even someone who received a link recently (the reason is new).
    const r = ben ? await sendLineageFixLink(db, ben, { userId: opts.userId ?? null, auto: true }) : null
    if (r?.ok && !r.mailError) mailsSent++; else mailsFailed++
  }
  res.applied = { nodesRejected, familiesRejected, failed, mailsSent, mailsFailed, mailSkipped }
  console.log(`[out-of-ref] ${nodesRejected} צמתים, ${familiesRejected} משפחות נדחו, ${mailsSent} מיילים (${mailsFailed} נכשלו, ${mailSkipped} בלי מייל)`)
  return res
}

/**
 * Reminder: anyone still rejected for this reason, who received the link at least
 * minHours ago. A new link (a new token, valid for 30 days) and the reminder version of the email.
 */
export async function remindOutOfRef(db: SupabaseClient, opts: { apply: boolean; minHours?: number; userId?: string | null }) {
  const minHours = opts.minHours ?? 12
  const rows = await fetchAllRows<{ id: string; id_number: string | null; email: string | null; deep_review_reason: string | null; lineage_link_sent_at: string | null }>((f, t) =>
    db.from('beneficiaries').select('id, id_number, email, deep_review_reason, lineage_link_sent_at')
      .eq('eligibility_status', 'rejected').like('deep_review_reason', `${OUT_OF_REF_PREFIX}%`).order('id').range(f, t))
  if (rows.error) throw new Error(rows.error)
  const cutoff = Date.now() - minHours * 3600_000
  const due = rows.rows.filter(r => isOutOfRefReason(r.deep_review_reason) && validEmail(r.email)
    && (!r.lineage_link_sent_at || new Date(r.lineage_link_sent_at).getTime() <= cutoff))
  if (!opts.apply) return { apply: false, stillRejected: rows.rows.length, due: due.length, tz: due.map(r => r.id_number) }
  let sent = 0, failed = 0
  for (const r of due) {
    const ben = await loadBenForLink(db, r.id)
    const res = ben ? await sendLineageFixLink(db, ben, { userId: opts.userId ?? null, auto: true, reminder: true }) : null
    if (res?.ok && !res.mailError) sent++; else failed++
  }
  console.log(`[out-of-ref] תזכורת: ${sent} נשלחו, ${failed} נכשלו`)
  return { apply: true, stillRejected: rows.rows.length, due: due.length, sent, failed }
}
