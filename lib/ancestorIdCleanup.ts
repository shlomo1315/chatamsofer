// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12: a family's ID number stamped on an ancestor node in
// gens 1–5 under a different name. The card showed the grandfather as "the registrant",
// and a fix by the family could have renamed an approved ancestor. Here the stamp is
// removed (the node itself is not touched). The previous ID number is kept in the activity log.
// The guard against it happening again: ancestorIsNotSelf in ensureBeneficiaryNode.
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { ancestorIsNotSelf } from './beneficiaryNode'
import { logActivity } from './activityLog'
import { EARLY_DEPTH } from './lineageDeviation'

const clean = (v: unknown) => String(v ?? '').replace(/\D/g, '')

export async function runAncestorIdCleanup(db: SupabaseClient, opts: { apply: boolean }) {
  const nodes = await fetchAllRows<{ id: string; name: string; generation: number; id_number: string | null }>((f, t) =>
    db.from('lineage_nodes').select('id, name, generation, id_number').lte('generation', EARLY_DEPTH).not('id_number', 'is', null).order('id').range(f, t))
  if (nodes.error) throw new Error(nodes.error)
  const stamped = nodes.rows.filter(n => clean(n.id_number))
  const ids = [...new Set(stamped.map(n => clean(n.id_number)))]
  const bens: { id: string; id_number: string; full_name: string | null; spouse_name: string | null; family_name: string | null }[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from('beneficiaries').select('id, id_number, full_name, spouse_name, family_name').in('id_number', ids.slice(i, i + 200))
    if (error) throw new Error(error.message)
    bens.push(...((data ?? []) as typeof bens))
  }
  const byTz = new Map(bens.map(b => [clean(b.id_number), b]))
  const wrong = stamped.flatMap(n => {
    const b = byTz.get(clean(n.id_number))
    return b && ancestorIsNotSelf(b, n) ? [{ node: n, ben: b }] : []
  })
  const list = wrong.map(w => ({ gen: w.node.generation, node: w.node.name, tz: w.node.id_number, family: [w.ben.family_name, w.ben.full_name].filter(Boolean).join(' ') }))
  if (!opts.apply) return { apply: false, stamped: stamped.length, wrong: wrong.length, list }

  let cleared = 0
  for (const w of wrong) {
    const { data, error } = await db.from('lineage_nodes').update({ id_number: null }).eq('id', w.node.id).eq('id_number', w.node.id_number as string).select('id')
    if (error || !data?.length) continue
    cleared++
    await logActivity(db, {
      userId: null, action: 'lineage_ancestor_id_cleared', entityType: 'lineage_node', entityId: w.node.id,
      details: { prevIdNumber: w.node.id_number, beneficiaryId: w.ben.id, nodeName: w.node.name, generation: w.node.generation },
    })
  }
  return { apply: true, stamped: stamped.length, wrong: wrong.length, cleared, list }
}
