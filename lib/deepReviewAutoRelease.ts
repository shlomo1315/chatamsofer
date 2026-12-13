// ─────────────────────────────────────────────────────────────────────────────
// שחרור אוטומטי מ"בדיקה מעמיקה" (שלמה, 30.11): משפחה שעומדת בשער חמשת הדורות
// הראשונים (שם, דור והורה מול הקובץ המאושר) עוברת ל"ממתין לאישור ראשוני" בלי
// לחיצה של המזכירות.
//
// מסלולי התיקון (עריכה בכרטיס, שיוך, קישור, בירור) משחררים כל אחד את התיק שלו.
// כאן הרשת לשינויים שאינם בתיק עצמו: אישור או עריכה של צומת בעץ, וטיפול בבקשה
// מהתור. הם מריצים את אותה תכנית כמו "חישוב מחדש" (planDeepReviewRecheck), אבל
// רק את השחרור: סיבות לא נדרסות, וסיבה שהמזכירות הקלידה לא נוגעים בה.
//
// ⚠️ best-effort: כשל כאן לא מפיל את הפעולה שהפעילה אותו.
// ⚠️ הקובץ המאושר נטען בהקפדה (loadApprovedRefStrict): כשל בטעינה = לא משחררים.
// ⚠️ מי שדווח אצלו דור נמוך מ-7 נשאר (כלל שבעת הדורות, lib/minGenerations).
// ─────────────────────────────────────────────────────────────────────────────

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from './fetchAllRows'
import { loadApprovedRefStrict } from './earlyLineageGate'
import { planDeepReviewRecheck, RECHECK_RELEASE_ACTION, type RecheckBen } from './deepReviewRecheck'
import { registrantGeneration, tooFewGenerations } from './minGenerations'
import { logActivity } from './activityLog'
import type { GapNode } from './deepReviewGaps'

export interface AutoReleaseResult { released: number; failed: number; reasonsUpdated?: number }

/**
 * אותו שחרור, בלי לעכב את התשובה למסך (השרת ב-ECS רץ ברציפות, כך שההבטחה
 * ממשיכה גם אחרי שהתשובה נשלחה). כשל נרשם ללוג בלבד.
 */
export function releaseDeepReviewInBackground(db: SupabaseClient, opts: { userId?: string | null; source: string }): void {
  void autoReleaseDeepReview(db, opts)
    .then(r => { if (r.released || r.failed) console.log(`[deep-review-auto-release] ${opts.source}: שוחררו ${r.released}, נכשלו ${r.failed}`) })
    .catch(e => console.error('[deep-review-auto-release]', e))
}

/** משחרר את כל התקינים שבבדיקה מעמיקה. userId = מי הפעיל את הפעולה שגרמה לכך. */
export async function autoReleaseDeepReview(
  db: SupabaseClient,
  opts: { userId?: string | null; source: string; refreshReasons?: boolean },
): Promise<AutoReleaseResult> {
  const none = { released: 0, failed: 0 }
  try {
    const bens = await fetchAllRows<RecheckBen>((f, t) => db.from('beneficiaries')
      .select('id, id_number, full_name, family_name, eligibility_status, deep_review_reason, lineage_node_id, lineage_chain, lineage_manual')
      .eq('eligibility_status', 'deep_review').order('id').range(f, t))
    if (bens.error || !bens.rows.length) return none

    const approved = await loadApprovedRefStrict(db)
    if (!approved) return none
    const nodes = await fetchAllRows<GapNode>((f, t) => db.from('lineage_nodes').select('id, name, parent_id, generation').range(f, t))
    if (nodes.error) return none

    // ⚠️ משתחרר רק מי שגם השרשרת השמורה שלו באורך 7 לפחות (כמו תמיד).
    const plan = planDeepReviewRecheck(bens.rows, new Map(nodes.rows.map(n => [n.id, n])), approved)
    plan.release = plan.release.filter(b => !tooFewGenerations(registrantGeneration(b.lineage_chain)))

    const now = new Date().toISOString()
    let released = 0, failed = 0
    for (const b of plan.release) {
      const { error } = await db.from('beneficiaries')
        .update({ eligibility_status: 'pending', deep_review_reason: null, updated_at: now })
        .eq('id', b.id).eq('eligibility_status', 'deep_review')
      if (error) { failed++; continue }
      released++
      await logActivity(db, {
        userId: opts.userId ?? null, action: RECHECK_RELEASE_ACTION, entityType: 'beneficiary', entityId: b.id,
        details: { prevReason: b.deep_review_reason ?? null, source: opts.source },
      })
    }
    // 🔴 (13.12) הסיבה בכרטסת מתעדכנת עם כל שינוי בעץ. אחרת נשאר כתוב "תקוע
    // בדור 4" אחרי שדור 4 אושר. סיבה שהמזכירות הקלידה לא נוגעים (plan.manual).
    let reasonsUpdated = 0
    if (opts.refreshReasons) {
      for (const { ben, reason } of plan.reasonUpdate) {
        const { error } = await db.from('beneficiaries')
          .update({ deep_review_reason: reason, updated_at: now })
          .eq('id', ben.id).eq('eligibility_status', 'deep_review')
        if (!error) reasonsUpdated++
      }
    }
    return { released, failed, reasonsUpdated }
  } catch (e) {
    console.error('[deep-review-auto-release]', e instanceof Error ? e.message : e)
    return none
  }
}
