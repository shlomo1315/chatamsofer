import { validateIsraeliId } from '@/lib/validation'
import { idDigits } from '@/lib/medicalRequest'

// קישור "סיוע לאלמנות ויתומים" (/aid/widows): כללים משותפים ללקוח ולשרת.
// הבקשות נשמרות בתור הסיוע (financial_aid_requests), כמו שאר בקשות הסיוע.

export const WIDOWS_VARIANT = 'widows'
export const ORPHAN = 'יתום/ה'
export const WIDOW_MARITAL = ['אלמנה', 'אלמן', 'נשואים', 'גרוש/ה', ORPHAN]
// מצבים שבהם תאריך הפטירה חובה
export const DECEASED_MARITAL = ['אלמנה', 'אלמן', ORPHAN]

export const OTHER_RELATION = 'אחר'
export const SUBMITTER_RELATIONS = ['בן/בת', 'אח/אחות', 'הורה', 'חתן/כלה', 'קרוב אחר', 'רב/ממליץ', 'שכן/מכר', 'גורם ציבורי', OTHER_RELATION]

export const NO_COMMITMENT = 'אין התחייבות למענק. כל בקשה עוברת בדיקה מעמיקה, ונחזור אליכם עם תשובה.'
export const FOR_OTHER_REJECTED = 'את הבקשה יכול להגיש רק מבקש הסיוע עצמו. בקשות עבור אדם אחר לא יתקבלו.'
export const SELF_ONLY_NOTICE = 'את הבקשה יכול להגיש רק מבקש הסיוע עצמו. בקשות עבור אדם אחר לא יתקבלו כלל! על כל הפרטים להיות של מקבל הסיוע בעצמו!'
export const NO_COMMITMENT_CONSENT = 'קראתי והבנתי שאין התחייבות'

export const widowAidType = (marital: string): 'widow' | 'orphans' => (marital === ORPHAN ? 'orphans' : 'widow')

// הכרטיס הרשום משתמש בניסוחים אחרים ("גרוש", "גרושה"). ממפים לרשימת הקישור.
export const toWidowMarital = (m: string): string => {
  const t = m.trim()
  if (/^נשו/.test(t)) return 'נשואים'
  if (/^גרוש/.test(t)) return 'גרוש/ה'
  return WIDOW_MARITAL.includes(t) ? t : ''
}

export interface SubmitterInput {
  name: string
  idNumber: string
  phone: string
  email: string
  relation: string
  relationText: string
}

const today = () => new Date().toISOString().slice(0, 10)
const validDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && v <= today()

export function validateSubmitter(s: SubmitterInput, recipientId: string): string | null {
  if (s.name.trim().length < 3) return 'יש למלא את שם המגיש.'
  if (!validateIsraeliId(idDigits(s.idNumber))) return 'תעודת הזהות של המגיש אינה תקינה.'
  if (idDigits(s.idNumber) === idDigits(recipientId)) return 'תעודת הזהות של המגיש חייבת להיות שונה מזו של מקבל הסיוע.'
  if (!/^[\d\-+ ]{7,15}$/.test(s.phone.trim())) return 'יש להזין טלפון תקין למגיש.'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email.trim())) return 'כתובת המייל של המגיש אינה תקינה.'
  if (!SUBMITTER_RELATIONS.includes(s.relation)) return 'יש לבחור קרבה למקבל הסיוע.'
  if (s.relation === OTHER_RELATION && !s.relationText.trim()) return 'יש לכתוב מה הקרבה.'
  return null
}

export interface WidowExtras {
  maritalStatus: string
  deceasedDate: string
  childrenCount: number
  consent: boolean
  forOther: boolean
  recipientId: string
  submitter?: SubmitterInput
  declaration?: boolean
}

// בדיקות שמיוחדות לקישור (מעבר ל-validateMedical). null = תקין.
export function validateWidowExtras(x: WidowExtras): string | null {
  if (x.forOther) return FOR_OTHER_REJECTED
  if (!x.consent) return 'יש לסמן שקראתם והבנתם שאין התחייבות.'
  if (!WIDOW_MARITAL.includes(x.maritalStatus)) return 'יש לבחור מצב משפחתי.'
  if (DECEASED_MARITAL.includes(x.maritalStatus) && !validDate(x.deceasedDate)) return 'יש להזין תאריך פטירה תקין.'
  if (x.maritalStatus === ORPHAN && x.childrenCount < 1) return 'ביתומים יש להוסיף לפחות ילד אחד.'
  if (x.forOther) {
    if (!x.submitter) return 'יש למלא את פרטי המגיש.'
    const e = validateSubmitter(x.submitter, x.recipientId)
    if (e) return e
    if (!x.declaration) return 'יש לאשר את הצהרת המגיש.'
  }
  return null
}

export type MatchMethod = 'session' | 'entered_id' | null

// שלושה נתונים נפרדים: מה ענה המגיש, האם נמצאה התאמה, ובאיזו דרך.
export interface IdentityRecord {
  claimed_descendant: boolean
  match_found: boolean
  match_method: MatchMethod
}

export function identityRecord(claimed: boolean, matched: boolean, viaSession: boolean): IdentityRecord {
  return { claimed_descendant: claimed, match_found: matched, match_method: matched ? (viaSession ? 'session' : 'entered_id') : null }
}

export type IdentityFlag = 'claimed_not_found' | 'found_but_denied' | null

export function identityFlag(r: { claimed_descendant?: boolean | null; match_found?: boolean | null }): IdentityFlag {
  if (r.claimed_descendant === true && r.match_found === false) return 'claimed_not_found'
  if (r.claimed_descendant === false && r.match_found === true) return 'found_but_denied'
  return null
}

export const IDENTITY_FLAG_LABEL: Record<Exclude<IdentityFlag, null>, string> = {
  claimed_not_found: 'טען שהוא נכד ולא נמצא ברשומות',
  found_but_denied: 'נמצא ברשומות למרות שענה שאינו נכד',
}

// ת.ז. לבדיקת כפילות: מקבל הסיוע, בן/בת הזוג והמגיש (ללא ריקים וללא כפילויות)
export function duplicateKeys(...ids: (string | null | undefined)[]): string[] {
  return [...new Set(ids.map(idDigits).filter(d => d.length >= 5))]
}
