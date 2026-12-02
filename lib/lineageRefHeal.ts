// ─────────────────────────────────────────────────────────────────────────────
// 🔴 ריפוי אוטומטי של הענף המאושר (02.12) — רץ כל שעה מ-instrumentation.
//
// ⚠️ ראו lib/lineageStatusGuard: הכתב סופר (דור 2) חזר ל"ממתין" ו-254 מתוך
// 378 הצמתים המאושרים נותקו מהבורר. השומר מונע את זה מעכשיו בכל הנתיבים
// המוכרים; הריפוי כאן תופס כל מה שעוקף אותם (נתיב חדש, עדכון ישיר במסד,
// ביטול מיזוג) ומחזיר את המצב תוך שעה.
//
// צומת מאושר מחדש רק כשכל אלה מתקיימים:
//   • דור 2–5, ויושב בקובץ המאושר במקומו (שם+דור+הורה) — הקובץ הוא מקור האמת;
//   • יש לו ילד מאושר — עדות שהיה מאושר, ולא כפיל ממתין שנוצר בהקלדה;
//   • ההורה שלו מאושר (או שורש) — מרפאים מלמעלה למטה, בסבבים;
//   • אין לו אח מאושר שתופס את אותו מקום בקובץ — לא מכפילים אדם בבורר.
//
// אחרי הריפוי: משפחות בבדיקה מעמיקה ששרשרתן עוברת דרך צומת שרופא, ושהבדיקה
// הרגילה (planDeepReviewRecheck — אותו כלי שבמסך הניהול) משחררת — משוחררות.
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ApprovedRefTreeLookup } from './lineageApprovedRef'
import { inApprovedRefSlot, type GuardNode } from './lineageStatusGuard'
import { lineageIdentityKey } from './lineageNameFormat'

export const HEAL_ACTION = 'lineage_ref_healed'
export const HEAL_RELEASE_ACTION = 'lineage_ref_heal_released'

export interface HealStep { id: string; name: string; generation: number; from: string | null }

/** תכנון טהור: אילו צמתים להחזיר ל"מאושר". */
export function planRefHeal(nodes: GuardNode[], ref: ApprovedRefTreeLookup): HealStep[] {
  const byId = new Map(nodes.map(n => [n.id, { ...n }]))
  const kids = new Map<string, GuardNode[]>()
  for (const n of byId.values()) {
    if (!n.parent_id) continue
    const arr = kids.get(n.parent_id) ?? []
    arr.push(n)
    kids.set(n.parent_id, arr)
  }
  const steps: HealStep[] = []
  // סבבים: ריפוי דור 2 מאפשר ריפוי דור 3 מתחתיו, וכן הלאה. לכל היותר 4 דורות.
  for (let round = 0; round < 6; round++) {
    let changed = false
    for (const n of byId.values()) {
      if (n.status === 'verified' || !n.parent_id) continue
      const parent = byId.get(n.parent_id)
      if (!parent || parent.status !== 'verified') continue
      if (!inApprovedRefSlot(n, byId, ref)) continue
      const children = kids.get(n.id) ?? []
      if (!children.some(c => byId.get(c.id)?.status === 'verified')) continue
      // ⚠️ אח מאושר עם אותו מפתח זהות = האדם כבר נגיש בבורר; זה כפיל ולא ריפוי.
      const key = lineageIdentityKey(n.name)
      const twin = (kids.get(parent.id) ?? []).some(s => {
        const sib = byId.get(s.id)!
        return sib.id !== n.id && sib.status === 'verified' && lineageIdentityKey(sib.name) === key
      })
      if (twin) continue
      steps.push({ id: n.id, name: n.name, generation: n.generation, from: n.status })
      n.status = 'verified'
      changed = true
    }
    if (!changed) break
  }
  return steps
}

/** תת-העצים של הצמתים שרופאו — לאיתור המשפחות שנפגעו. */
export function subtreeOf(nodes: { id: string; parent_id: string | null }[], roots: string[]): Set<string> {
  const kids = new Map<string, string[]>()
  for (const n of nodes) {
    if (!n.parent_id) continue
    const arr = kids.get(n.parent_id) ?? []
    arr.push(n.id)
    kids.set(n.parent_id, arr)
  }
  const out = new Set<string>()
  const stack = [...roots]
  while (stack.length) {
    const id = stack.pop() as string
    if (out.has(id)) continue
    out.add(id)
    stack.push(...(kids.get(id) ?? []))
  }
  return out
}

let _running = false

/**
 * הריצה עצמה. best-effort: כשל נרשם ללוג ואינו זורק.
 * ⚠️ הקובץ המאושר נטען קפדנית — כשל בטעינה = לא נוגעים בכלום.
 */
export async function runRefHeal(db: SupabaseClient): Promise<{ healed: HealStep[]; released: number } | null> {
  if (_running) return null
  _running = true
  try {
    const { fetchAllRows } = await import('./fetchAllRows')
    const { loadApprovedRefStrict } = await import('./earlyLineageGate')
    const { logActivity } = await import('./activityLog')
    const { invalidateLineageCache } = await import('./lineageSync')

    const ref = await loadApprovedRefStrict(db)
    if (!ref) { console.error('[ref-heal] הקובץ המאושר לא נטען — לא בוצע דבר'); return null }
    const { rows: nodes, error } = await fetchAllRows<GuardNode>((f, t) =>
      db.from('lineage_nodes').select('id, name, parent_id, generation, status').order('id').range(f, t))
    if (error || !nodes.length) { console.error('[ref-heal] טעינת העץ נכשלה:', error); return null }

    const steps = planRefHeal(nodes, ref)
    if (!steps.length) return { healed: [], released: 0 }

    const at = new Date().toISOString()
    const healed: HealStep[] = []
    for (const s of steps) {
      const { data, error: upErr } = await db.from('lineage_nodes').update({
        // ⚠️ approval_source מוגבל במסד (legacy|staff|bulk|family|import). 'import' = מקור האישור הוא
        // הקובץ המאושר. 'ref_heal' נדחה ב-check constraint והריפוי נכשל בשקט בריצה הראשונה (02.12).
        status: 'verified', approval_source: 'import', approved_at: at, approved_by: null,
        approval_note: 'ריפוי אוטומטי: צומת מהקובץ המאושר שאיבד את האישור בזמן שצאצאיו מאושרים',
        rejection_reason: null, rejected_at: null, rejected_by: null, updated_at: at,
      }).eq('id', s.id).neq('status', 'verified').select('id')
      if (upErr) { console.error('[ref-heal] עדכון נכשל:', s.name, upErr.message); continue }
      if (!data?.length) continue
      healed.push(s)
      console.error(`[ref-heal] 🔴 הוחזר לאישור: ${s.name} (דור ${s.generation}, היה ${s.from ?? 'ריק'})`)
      await logActivity(db, {
        userId: null, action: HEAL_ACTION, entityType: 'lineage_node', entityId: s.id,
        details: { name: s.name, generation: s.generation, previousStatus: s.from },
      })
    }
    if (healed.length) invalidateLineageCache()

    // ── משפחות שנתקעו בבדיקה מעמיקה מתחת לצמתים שרופאו ──
    let released = 0
    if (healed.length) {
      const { planDeepReviewRecheck } = await import('./deepReviewRecheck')
      type RecheckBen = import('./deepReviewRecheck').RecheckBen
      const under = subtreeOf(nodes, healed.map(h => h.id))
      const { rows: bens } = await fetchAllRows<RecheckBen>((f, t) => db.from('beneficiaries')
        .select('id, id_number, full_name, family_name, eligibility_status, deep_review_reason, lineage_node_id, lineage_chain, lineage_manual')
        .eq('eligibility_status', 'deep_review').order('id').range(f, t))
      const affected = bens.filter(b => b.lineage_node_id && under.has(b.lineage_node_id))
      const plan = planDeepReviewRecheck(affected, new Map(nodes.map(n => [n.id, n])), ref)
      for (const b of plan.release) {
        const { data, error: bErr } = await db.from('beneficiaries')
          .update({ eligibility_status: 'pending', deep_review_reason: null, updated_at: at })
          .eq('id', b.id).eq('eligibility_status', 'deep_review').select('id')
        if (bErr || !data?.length) continue
        released++
        await logActivity(db, {
          userId: null, action: HEAL_RELEASE_ACTION, entityType: 'beneficiary', entityId: b.id,
          details: { prevReason: b.deep_review_reason ?? null, healed: healed.map(h => h.name) },
        })
      }
      console.error(`[ref-heal] רופאו ${healed.length} צמתים, שוחררו ${released} משפחות מבדיקה מעמיקה`)
    }
    return { healed, released }
  } catch (e) {
    console.error('[ref-heal] נכשל:', e instanceof Error ? e.message : e)
    return null
  } finally {
    _running = false
  }
}
