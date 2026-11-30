// ─────────────────────────────────────────────────────────────────────────────
// שער סדר הדורות בהגשת בקשה (לידה, הלוואה).
//
// 🔴 ההודעה בטופס מבטיחה: "הבקשה לא תיקלט אם יש טעות בסדר הדורות". ההבטחה
// נאכפת כאן, בשרת — לא רק בלקוח. כרטסת שנדחתה (rejected) נחסמת כבר היום;
// הבדיקה הנוספת תופסת כרטסת שעדיין לא עודכנה אך השרשרת שלה מדווחת על פחות
// משבעה דורות (lib/minGenerations).
// ─────────────────────────────────────────────────────────────────────────────
import { registrantGeneration, tooFewGenerations, tooFewMessage } from './minGenerations'

export const LINEAGE_REJECT_NOTE =
  'הבקשה לא נקלטה: סדר הדורות שלכם שגוי. יש לתקן אותו בכפתור "תיקון סדר הדורות" ולהגיש שוב.'

/** מחזיר הודעת שגיאה כשסדר הדורות שגוי, או null כשאפשר להמשיך. */
export function lineageGateError(ben: { lineage_chain?: unknown }): string | null {
  const generation = registrantGeneration(ben.lineage_chain)
  if (!tooFewGenerations(generation)) return null
  return `${tooFewMessage(generation as number)} ${LINEAGE_REJECT_NOTE}`
}
