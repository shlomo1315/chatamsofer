import type { HolidayMessages } from '@/lib/holidayPhoneMessages'

// ─────────────────────────────────────────────────────────────────────────────
// הפעלת כרטיס וטעינתו בשלוחת החגים, אחרי שליחת השוברים (שלב "החלוקה פתוחה").
//
// 🔴 כבוי כברירת מחדל: רק HOLIDAY_CARD_ACTIVATION=1 מדליק. כשהוא כבוי, התפריט
// והשיחה בדיוק כמו קודם. ההדלקה היא החלטה של שלמה בלבד.
//
// הזיהוי כאן חמור מבחלוקה הקודמת (שם הטלפון לבדו זיהה, ות"ז נדרשה רק בטלפון
// משותף): המתקשר חייב להיות ממספר רשום, וגם להקיש ת"ז של משפחה על אותו מספר.
// ─────────────────────────────────────────────────────────────────────────────

export const cardActivationEnabled = () => process.env.HOLIDAY_CARD_ACTIVATION === '1'

/** נוסחי ברירת מחדל להודעות החדשות (עד שיוספו למסך הנוסחים). */
export const ACTIVATION_MESSAGES: HolidayMessages = {
  phase_menu_activation: {
    text: 'שלוחת חלוקת חנוכה. להפעלת הכרטיס שלכם הקישו 1. לבדיקת הזכאות שלכם הקישו 2. לשמיעת המוקד שבחרתם הקישו 3. להודעות כלליות הקישו 4. לקבלת השובר בפקס הקישו 5',
  },
  activation_ask_id: {
    text: 'להפעלת הכרטיס, נא הקישו מספר תעודת זהות כולל ספרת ביקורת, ולסיום סולמית',
  },
}

export interface ActivationCandidate {
  id: string
  id_number: string | null | undefined
  spouse_id_number?: string | null
}

export type ActivationMatch =
  | { ok: true; familyId: string }
  | { ok: false; reason: 'phone_unknown' | 'id_not_on_phone' }

const norm = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '').padStart(9, '0')

/**
 * המשפחה להפעלה: חייבת להיות רשומה על מספר המתקשר (candidates כבר סוננו לפי טלפון),
 * והת"ז שהוקשה (של הבעל או של האשה) חייבת להתאים לאחת מהן. בלי ת"ז תואמת — אין הפעלה.
 */
export function matchFamilyByPhoneAndId(candidates: ActivationCandidate[], typedId: string): ActivationMatch {
  if (!candidates.length) return { ok: false, reason: 'phone_unknown' }
  const typed = String(typedId ?? '').replace(/\D/g, '')
  if (!typed) return { ok: false, reason: 'id_not_on_phone' }
  const want = norm(typed)
  const hit = candidates.find(c => [c.id_number, c.spouse_id_number].some(v => String(v ?? '').replace(/\D/g, '') !== '' && norm(v) === want))
  return hit ? { ok: true, familyId: hit.id } : { ok: false, reason: 'id_not_on_phone' }
}
