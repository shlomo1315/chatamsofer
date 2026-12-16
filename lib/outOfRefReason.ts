// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (Shlomo) — "סדר הדורות אינו תקין": a family whose chain passes through
// a node in generations 2–5 that is not in the approved file.
//
// Unlike "פחות משבעה דורות" (missing generations), here the generations that
// exist are wrong. The handling is the same: rejected, a link to fix, and while it
// is not fixed — the personal area is blocked (rejected screen). Not deep review:
// the family fixes it itself. After the fix, saveFamilyChain decides as usual.
//
// ⚠️ A separate file with no imports: lineageInquiry and familyLineageEdit both
// read it, and lib/outOfRefRejection imports lineageInquiry (a cycle).
// ─────────────────────────────────────────────────────────────────────────────

export const OUT_OF_REF_PREFIX = 'סדר הדורות אינו תקין'

/**
 * 🔴 The text the family sees on the rejected screen in the personal area. It is also the node's reason:
 * the trigger beneficiary_keep_rejected (20261201) copies the node's rejection_reason to
 * every family linked directly to it — so it must be written for the family.
 */
export const OUT_OF_REF_FAMILY_TEXT = 'רישום סדר הדורות שלכם אינו תקין, ועליכם לתקן אותו מחדש דרך הקישור שנשלח אליכם במייל. כל עוד סדר הדורות לא יתוקן, לא תוכלו להיכנס למערכת ולקבל הטבות.'
export const OUT_OF_REF_NODE_REASON = OUT_OF_REF_FAMILY_TEXT

export function outOfRefReason(generation: number, name: string): string {
  return `${OUT_OF_REF_PREFIX}: דור ${generation} ("${name.trim()}") אינו בייחוס המאושר. על המשפחה לתקן את סדר הדורות`
}

export function isOutOfRefReason(reason: string | null | undefined): boolean {
  return String(reason ?? '').trim().startsWith(OUT_OF_REF_PREFIX)
}
