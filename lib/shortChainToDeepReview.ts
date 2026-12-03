// ─────────────────────────────────────────────────────────────────────────────
// סדר דורות קצר → בדיקה מעמיקה, אוטומטית (שלמה, 03.12).
//
// 🔴 "סיכמנו שאין פחות משבעה דורות". תיק ב"ממתין לאישור ראשוני" עם 6 דורות
// ישב שם והבאנר האדום צעק, אבל אף אחד לא העביר אותו. הבדיקה המרוכזת
// (lib/minGenerationsSweep) דחתה דור 5 ומטה, ואת דור 6 השאירה "גבולי" בלי
// לגעת. כאן הרשת: כל שעה (instrumentation.ts), כל תיק 'pending'/'review'
// שהדור שלו נמוך מ-7 עובר ל-'deep_review' עם הסיבה של הכלל.
//
// ⚠️ מעבר לבדיקה מעמיקה, לא דחייה: לא נשלח שום מייל, והמזכירות מחליטה.
// ⚠️ הסיבה היא tooFewReason — סיבה "אוטומטית" (isAutoDeepReason), כך שכשהשרשרת
//    תושלם ל-7, השחרור האוטומטי (lib/deepReviewAutoRelease) יחזיר לממתין.
// ⚠️ docs_pending / docs_returned לא נוגעים: הם באמצע מעגל תיקון מול המשפחה.
// ⚠️ הדור לפי benGeneration (שרשרת + צומת בעץ + ידני) — אותו חישוב שהשחרור
//    משתמש בו, אחרת תיק היה קופץ הלוך-חזור כל שעה.
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { benGeneration } from './deepReviewRecheck'
import type { GapBen, GapNode } from './deepReviewGaps'
import { TOO_FEW_PREFIX, isTooFewReason, tooFewGenerations, tooFewReason } from './minGenerations'
import { logActivity } from './activityLog'
import { autoSendLineageFixLink } from './lineageInquiry'
import { linkSentRecently } from './lineageInquiryTag'

export const SHORT_CHAIN_STATUSES = ['pending', 'review'] as const
export const SHORT_CHAIN_ACTION = 'short_chain_to_deep_review'

/**
 * 🔴 שלמה, 03.12 ערב: "מי שבדור 5 ומטה — מיד בסטטוס נדחה". דור 6 נשאר ב"ממתין
 * לאישור ראשוני" בינתיים (243 משפחות דור 6 הועברו ב-12:00 לבדיקה מעמיקה והוחזרו).
 */
export const SHORT_CHAIN_MAX_GENERATION = 5

export interface ShortChainMove { ben: GapBen; generation: number; reason: string }

export function planShortChainToDeepReview(bens: GapBen[], byId: Map<string, GapNode>): ShortChainMove[] {
  const open = new Set<string>(SHORT_CHAIN_STATUSES)
  const out: ShortChainMove[] = []
  for (const b of bens) {
    if (!open.has(String(b.eligibility_status ?? ''))) continue
    const generation = benGeneration(b, byId)
    if (generation == null || !tooFewGenerations(generation) || generation > SHORT_CHAIN_MAX_GENERATION) continue
    out.push({ ben: b, generation, reason: tooFewReason(generation) })
  }
  return out
}

/** מעביר את כל הקצרים לבדיקה מעמיקה. best-effort: כשל נרשם ללוג בלבד. */
export async function runShortChainToDeepReview(
  db: SupabaseClient,
  opts: { userId?: string | null; source: string },
): Promise<{ moved: number; failed: number }> {
  const none = { moved: 0, failed: 0 }
  try {
    const [nodes, bens] = await Promise.all([
      fetchAllRows<GapNode>((f, t) => db.from('lineage_nodes').select('id, name, parent_id, generation').range(f, t)),
      fetchAllRows<GapBen>((f, t) => db.from('beneficiaries')
        .select('id, id_number, full_name, family_name, eligibility_status, lineage_node_id, lineage_chain, lineage_manual')
        .in('eligibility_status', [...SHORT_CHAIN_STATUSES]).order('id').range(f, t)),
    ])
    // 🔴 עץ חלקי = דורות שגויים. כשל בטעינה = לא נוגעים בכלום.
    if (nodes.error || bens.error) return none

    const plan = planShortChainToDeepReview(bens.rows, new Map(nodes.rows.map(n => [n.id, n])))
    const now = new Date().toISOString()
    let moved = 0, failed = 0
    for (const m of plan) {
      const { data, error } = await db.from('beneficiaries')
        .update({ eligibility_status: 'rejected', deep_review_reason: m.reason, updated_at: now })
        .eq('id', m.ben.id).eq('eligibility_status', String(m.ben.eligibility_status))
        .select('id')
      if (error) { failed++; continue }
      if (!data?.length) continue   // הסטטוס השתנה בינתיים
      moved++
      await logActivity(db, {
        userId: opts.userId ?? null, action: SHORT_CHAIN_ACTION, entityType: 'beneficiary', entityId: m.ben.id,
        details: { prevStatus: m.ben.eligibility_status, generation: m.generation, source: opts.source },
      })
    }
    // 🔴 (03.12, שלמה) כל מי שקצר מ-7 מקבל קישור: "סדר הדורות אינו מעודכן, חובה לעדכן".
    // כולל מי שכבר ישב בבדיקה מעמיקה או נדחה מאותה סיבה. autoSendLineageFixLink
    // מדלג על מי שאין לו מייל תקין או שכבר קיבל קישור בתוקף (30 יום) — אין כפילויות.
    const toLink = await fetchAllRows<{ id: string; deep_review_reason: string | null; lineage_link_sent_at: string | null }>((f, t) =>
      db.from('beneficiaries')
        .select('id, deep_review_reason, lineage_link_sent_at')
        .in('eligibility_status', ['deep_review', 'rejected'])
        .like('deep_review_reason', `${TOO_FEW_PREFIX}%`)
        .order('id').range(f, t))
    let linksSent = 0
    for (const r of toLink.rows) {
      if (!isTooFewReason(r.deep_review_reason) || linkSentRecently(r.lineage_link_sent_at)) continue
      if (await autoSendLineageFixLink(db, r.id, opts.userId ?? null)) linksSent++
    }
    if (moved || failed || linksSent) console.log(`[short-chain] ${moved} נדחו (דור 5 ומטה), ${failed} נכשלו, ${linksSent} קישורים נשלחו (${opts.source})`)
    return { moved, failed }
  } catch (e) {
    console.error('[short-chain]', e instanceof Error ? e.message : e)
    return none
  }
}
