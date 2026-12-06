// ─────────────────────────────────────────────────────────────────────────────
// כרטיסים שפג תוקפם — חסימת שיוך מחדש של כרטיס מחלוקה קודמת (06.12).
//
// 🔴 ב-06.12 נותקו בנדרים כ-5,750 כרטיסי תשרי בקבוצת "חלוקת חגים". ניתוק
// בנדרים אינו "שורף" את הכרטיס: הוא נעשה פנוי, ומשפחה שתקיש בחנוכה את מספר
// הכרטיס הישן שלה הייתה משייכת אותו מחדש — והכסף נטען על כרטיס ישן.
//
// ⚠️ החסימה בשרת שלנו, *לפני* הפנייה לנדרים. בנדרים אין פקודה לחסימת כרטיס.
//
// שני מקורות:
//  1. distribution_recipients — הכרטיס הופיע אצלנו בחלוקה *אחרת*.
//  2. app_settings.holiday_retired_cards — רשימה שנאספה מנדרים (כרטיסים
//     שנותקו ושלא נשמרו אצלנו, למשל ששויכו במוקד או ידנית בנדרים).
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'

export const RETIRED_CARDS_KEY = 'holiday_retired_cards'
export const RETIRED_CARD_ERROR =
  'כרטיס זה שייך לחלוקה קודמת ואינו בתוקף. נא להשתמש בכרטיס החדש שקיבלתם במוקד'

const onlyDigits = (v: unknown) => String(v ?? '').replace(/\D/g, '')

/** כל הצורות שבהן מספר כרטיס עשוי להישמר אצלנו: ספרות, ובקבוצות של 4 עם רווח. */
export function cardNumberForms(card: string): string[] {
  const d = onlyDigits(card)
  if (!d) return []
  const spaced = d.match(/.{1,4}/g)?.join(' ') ?? d
  return spaced === d ? [d] : [d, spaced]
}

/** פענוח הרשימה השמורה — מערך מספרים או אובייקט { cards: [...] }. ערך פגום = רשימה ריקה. */
export function parseRetiredList(raw: unknown): Set<string> {
  if (raw == null || raw === '') return new Set()
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw
    const arr = Array.isArray(v) ? v : Array.isArray((v as { cards?: unknown })?.cards) ? (v as { cards: unknown[] }).cards : []
    return new Set(arr.map(onlyDigits).filter(Boolean))
  } catch { return new Set() }
}

let listCache: { at: number; set: Set<string> } | null = null
const LIST_TTL_MS = 60_000

async function retiredList(db: SupabaseClient): Promise<Set<string>> {
  if (listCache && Date.now() - listCache.at < LIST_TTL_MS) return listCache.set
  const { data } = await db.from('app_settings').select('value').eq('key', RETIRED_CARDS_KEY).maybeSingle()
  const set = parseRetiredList((data as { value?: unknown } | null)?.value)
  listCache = { at: Date.now(), set }
  return set
}

/**
 * האם הכרטיס שייך לחלוקה קודמת ולכן אסור לשייך אותו.
 *
 * ⚠️ כשל בשאילתה *אינו* חוסם: תקלה רגעית במסד לא תשאיר משפחה עם כרטיס חדש
 * ותקין בלי אפשרות לשייך. הכשל נרשם בלוג.
 */
export async function isRetiredHolidayCard(
  db: SupabaseClient, card: string, currentDistributionId: string,
): Promise<boolean> {
  const forms = cardNumberForms(card)
  if (!forms.length) return false
  try {
    const { data, error } = await db.from('distribution_recipients')
      .select('id')
      .in('card_number', forms)
      .neq('distribution_id', currentDistributionId)
      .limit(1)
    if (error) console.error('[holidayRetiredCards] בדיקת חלוקות קודמות נכשלה:', error.message)
    else if (data && data.length) return true
  } catch (e) { console.error('[holidayRetiredCards] בדיקת חלוקות קודמות נכשלה:', e) }
  try {
    return (await retiredList(db)).has(forms[0])
  } catch (e) {
    console.error('[holidayRetiredCards] קריאת רשימת הכרטיסים הישנים נכשלה:', e)
    return false
  }
}
