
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
const digitsOf = (v: string) => v.replace(/\D/g, '')

/**
 * 🔴 16.12.2026 (שלמה): טלפון של רב או עסקן חייב להיות מספר אמיתי ולא שגוי.
 * מעבר למבנה (נייד 05X בעשר ספרות, נייח בתשע): קידומת נייח קיימת בלבד,
 * ונדחים מספרי מילוי כמו 050-0000000, 052-1111111, 054-1234567.
 */
export function isRealContactPhone(v: string): boolean {
  const d = digitsOf(v)
  const mobile = /^05\d{8}$/.test(d)
  const voip = /^07[2-9]\d{7}$/.test(d) // 072–079: עשר ספרות
  const land = /^0[2-489]\d{7}$/.test(d)
  if (!mobile && !voip && !land) return false
  const sub = d.slice(land ? 2 : 3)
  if (/^(\d)\1+$/.test(sub)) return false
  if ('01234567890'.includes(sub) || '09876543210'.includes(sub)) return false
  return true
}

export const OWN_PHONE_MSG = 'זה מספר הטלפון של המבקש. יש להזין את המספר של הרב או של העסקן עצמו.'

/** own: הטלפונים של המבקש עצמו — הם אינם הטלפון של הרב או של העסקן */
export function contactErrors(c: AidContacts, own: string[] = []): Partial<Record<ContactField, string>> {
  const bad: Partial<Record<ContactField, string>> = {}
  const mine = new Set(own.map(digitsOf).filter(Boolean))
  const phoneError = (v: string, msg: string) => (!isRealContactPhone(v) ? msg : mine.has(digitsOf(v)) ? OWN_PHONE_MSG : '')
  if (!filled(c.rabbiName)) bad.rabbiName = MSG.rabbiName
  const rp = phoneError(c.rabbiPhone, MSG.rabbiPhone)
  if (rp) bad.rabbiPhone = rp
  // עסקן לא חובה, אבל טלפון שהוקלד חייב להיות תקין
  const ap = filled(c.askanPhone) ? phoneError(c.askanPhone, MSG.askanPhone) : ''
  if (ap) bad.askanPhone = ap
  return bad
}

/** ההודעה לשורת השגיאה (בדפדפן ובשרת), או '' כשהכול תקין */
export function firstContactError(c: AidContacts, own: string[] = []): string {
  const bad = contactErrors(c, own)
  if (bad.rabbiPhone === OWN_PHONE_MSG || bad.askanPhone === OWN_PHONE_MSG) return OWN_PHONE_MSG
  if (bad.rabbiName || bad.rabbiPhone) return CONTACT_REQUIRED_MSG
  return bad.askanPhone ?? ''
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
const rabbiDone = (c: AidContacts) => filled(c.rabbiName) && isRealContactPhone(c.rabbiPhone)
export const referrerName = (c: AidContacts) => (rabbiDone(c) ? c.rabbiName : c.askanName).trim()
