import { isAutoRejection } from '@/lib/familyLineageEdit'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 16.12.2026 (שלמה): "נדחה" בשלוחת החגים — שני סוגים.
//   נדחה אוטומטית (סדר דורות: פחות מ-7 / דור 2–5 מחוץ לקובץ) ⇒ נכנסים ומשייכים כרטיס חנוכה,
//     ומיד בכניסה לקו שומעים הודעה לעדכן שוב את סדר הדורות (lineage_fault_notice).
//   נדחה ידנית (החלטת המשרד) ⇒ אין כניסה. שומעים שהרישום נדחה ואת הסיבה (rejection_reason).
// ─────────────────────────────────────────────────────────────────────────────

export type RejectFields = {
  eligibility_status: string | null
  deep_review_reason?: string | null
  rejection_reason?: string | null
}
export type RejectGate = { kind: 'none' } | { kind: 'auto' } | { kind: 'manual'; reason: string }

/** הסיבה כפי שתוקרא בטלפון: שורה אחת, בלי סימנים שהקול מקריא, עד 300 תווים. ריק = אין סיבה. */
export function spokenRejectReason(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/[\r\n]+/g, '. ')
    .replace(/[*_#<>{}[\]|"״]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/(\.\s*){2,}/g, '. ')
    .trim()
    .replace(/[.\s]+$/, '')
    .slice(0, 300)
}

export function rejectionGate(ben: RejectFields): RejectGate {
  if (ben.eligibility_status !== 'rejected') return { kind: 'none' }
  if (isAutoRejection(ben.eligibility_status, ben.deep_review_reason, ben.rejection_reason)) return { kind: 'auto' }
  return { kind: 'manual', reason: spokenRejectReason(ben.rejection_reason) }
}

/**
 * מה עושים בכניסה לקו לפי המשפחות שעל מספר המתקשר.
 * חסימה — רק כשכל המשפחות על המספר נדחו ידנית (טלפון משותף עם משפחה תקינה לא נחסם).
 * הודעה — כשאחת מהן נדחתה אוטומטית.
 */
export function callerEntryGate(families: RejectFields[]): { block: { reason: string } | null; notice: boolean } {
  const gates = families.map(rejectionGate)
  const manual = gates.filter((g): g is { kind: 'manual'; reason: string } => g.kind === 'manual')
  const block = gates.length > 0 && manual.length === gates.length ? { reason: manual.find(g => g.reason)?.reason ?? '' } : null
  return { block, notice: !block && gates.some(g => g.kind === 'auto') }
}

/** מפתח ההודעה והמשתנים לנדחה ידנית: עם סיבה, או בלי כשלא נרשמה. */
export const manualRejectMessage = (reason: string): [string, Record<string, string>?] =>
  reason ? ['family_rejected_reason', { reason }] : ['family_rejected_noreason']
