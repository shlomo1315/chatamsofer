import { validatePhoneOrLandline } from '@/lib/validation'

// אנשי קשר בטופס הסיוע: רב או עסקן שמכיר ומלווה את המקרה. חובה לפחות אחד מהם, עם שם וטלפון תקין.
// נשמרים בתוך applicant_details.contacts, בלי עמודות חדשות.
export interface AidContacts {
  rabbiName: string
  rabbiRole: string
  rabbiPhone: string
  askanName: string
  askanPhone: string
}

export const EMPTY_CONTACTS: AidContacts = { rabbiName: '', rabbiRole: '', rabbiPhone: '', askanName: '', askanPhone: '' }

export type ContactField = keyof AidContacts

const MSG: Record<ContactField, string> = {
  rabbiName: 'יש להזין את שם הרב.',
  rabbiRole: '',
  rabbiPhone: 'יש להזין מספר טלפון תקין של הרב.',
  askanName: 'יש להזין את שם העסקן.',
  askanPhone: 'יש להזין מספר טלפון תקין של העסקן.',
}

export const CONTACT_REQUIRED_MSG = 'יש למלא פרטים של רב או של עסקן שמכיר ומלווה את המקרה (שם וטלפון). מספיק אחד מהם.'

const filled = (v: string) => v.trim().length > 0

const rabbiDone = (c: AidContacts) => filled(c.rabbiName) && !!validatePhoneOrLandline(c.rabbiPhone)
const askanDone = (c: AidContacts) => filled(c.askanName) && !!validatePhoneOrLandline(c.askanPhone)

export function contactErrors(c: AidContacts): Partial<Record<ContactField, string>> {
  // לפחות אחד שלם: אם יש כזה, מה שחלקי בצד השני לא חוסם
  if (rabbiDone(c) || askanDone(c)) return {}
  const rabbiTouched = filled(c.rabbiName) || filled(c.rabbiPhone)
  const askanTouched = filled(c.askanName) || filled(c.askanPhone)
  const bad: Partial<Record<ContactField, string>> = {}
  // לא התחילו אף אחד: מסמנים את הרב; התחילו רק אחד: מסמנים את מה שחסר בו
  const markRabbi = rabbiTouched || !askanTouched
  const markAskan = askanTouched || !rabbiTouched
  if (markRabbi) {
    if (!filled(c.rabbiName)) bad.rabbiName = MSG.rabbiName
    if (!validatePhoneOrLandline(c.rabbiPhone)) bad.rabbiPhone = MSG.rabbiPhone
  }
  if (markAskan && (askanTouched || !markRabbi)) {
    if (!filled(c.askanName)) bad.askanName = MSG.askanName
    if (!validatePhoneOrLandline(c.askanPhone)) bad.askanPhone = MSG.askanPhone
  }
  return bad
}

const clean = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max)

// נקרא בשרת מהטופס (JSON). ערכים לא תקינים נחתכים, והשרת בודק שוב את הטלפונים.
export function parseContacts(raw: string): AidContacts {
  let o: Record<string, unknown> = {}
  try { const j = JSON.parse(raw); if (j && typeof j === 'object') o = j as Record<string, unknown> } catch { /* ריק */ }
  return {
    rabbiName: clean(o.rabbiName, 120), rabbiRole: clean(o.rabbiRole, 120), rabbiPhone: clean(o.rabbiPhone, 20),
    askanName: clean(o.askanName, 120), askanPhone: clean(o.askanPhone, 20),
  }
}

// השם שנשמר ב-referrer: הרב אם מולא, אחרת העסקן
export const referrerName = (c: AidContacts) => (rabbiDone(c) ? c.rabbiName : c.askanName).trim()
