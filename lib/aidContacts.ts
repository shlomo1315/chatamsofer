import { validatePhoneOrLandline } from '@/lib/validation'

// אנשי קשר בטופס הסיוע: הרב הממליץ (חובה, שם וטלפון תקין) ועסקן מלווה (לא חובה).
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

// 🔴 15.12.2026 (שלמה): שם הרב הממליץ ומספר הטלפון שלו — חובה תמיד. עסקן — לא חובה.
export const CONTACT_REQUIRED_MSG = 'יש למלא את שם הרב הממליץ ומספר טלפון תקין שלו.'

const filled = (v: string) => v.trim().length > 0

export function contactErrors(c: AidContacts): Partial<Record<ContactField, string>> {
  const bad: Partial<Record<ContactField, string>> = {}
  if (!filled(c.rabbiName)) bad.rabbiName = MSG.rabbiName
  if (!validatePhoneOrLandline(c.rabbiPhone)) bad.rabbiPhone = MSG.rabbiPhone
  // עסקן לא חובה, אבל טלפון שהוקלד חייב להיות תקין
  if (filled(c.askanPhone) && !validatePhoneOrLandline(c.askanPhone)) bad.askanPhone = MSG.askanPhone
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
const rabbiDone = (c: AidContacts) => filled(c.rabbiName) && !!validatePhoneOrLandline(c.rabbiPhone)
export const referrerName = (c: AidContacts) => (rabbiDone(c) ? c.rabbiName : c.askanName).trim()
