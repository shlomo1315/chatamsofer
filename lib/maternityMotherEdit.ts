import { validatePhone, validatePhoneOrLandline } from './validation'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 17.12.2026 (שלמה): "שהמזכירות תוכל לערוך ולתקן פרטים של יולדות".
// פרטי הקשר של היולדת נשמרים בכרטסת המשפחה (beneficiaries), ועד היום נערכו רק
// מכרטסת הצאצא — בהרשאת עריכה בצאצאים. מדף עריכת היולדת מספיקה הרשאת עריכה
// ביולדות, ולכן רק השדות האלה: לא ת"ז, לא סטטוס ולא סדר הדורות.
// השם נערך כבר בכרטיס היולדת (BeneficiaryNameEditor).
// ─────────────────────────────────────────────────────────────────────────────
export const MOTHER_FIELDS = ['phone', 'phone2', 'email', 'address', 'city', 'spouse_name'] as const
export type MotherField = (typeof MOTHER_FIELDS)[number]
export type MotherPatch = Partial<Record<MotherField, string | null>>

const MAX = 120
const digits = (s: string) => s.replace(/\D/g, '')

/** מנקה ובודק את השינויים. ריק = null. רק שדות מהרשימה. */
export function cleanMotherPatch(raw: unknown): { ok: true; patch: MotherPatch } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'אין שינויים' }
  const patch: MotherPatch = {}
  for (const k of MOTHER_FIELDS) {
    if (!(k in (raw as Record<string, unknown>))) continue
    const v = (raw as Record<string, unknown>)[k]
    if (v != null && typeof v !== 'string') return { ok: false, error: 'ערך לא תקין' }
    const s = String(v ?? '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, MAX)
    if (!s) { patch[k] = null; continue }
    if (k === 'phone') {
      if (!validatePhone(s)) return { ok: false, error: 'הטלפון הראשי חייב להיות נייד תקין (10 ספרות, מתחיל ב-05)' }
      patch[k] = digits(s); continue
    }
    if (k === 'phone2') {
      if (!validatePhoneOrLandline(s)) return { ok: false, error: 'הטלפון הנוסף אינו תקין' }
      patch[k] = digits(s); continue
    }
    if (k === 'email') {
      const e = s.toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { ok: false, error: 'כתובת המייל אינה תקינה' }
      patch[k] = e; continue
    }
    patch[k] = s
  }
  if (!Object.keys(patch).length) return { ok: false, error: 'אין שינויים' }
  return { ok: true, patch }
}
