// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (שלמה) — מתי משפחה מתקנת בעצמה את סדר הדורות, ולאן היא עוברת אחרי.
//
//   • רק המשפחה עצמה, ורק את סדר הדורות שלה (סשן האזור האישי / קישור אישי).
//   • רק כשהיא "ממתין לאישור" או "בדיקה מעמיקה". משפחה שאושרה — אין עריכה.
//     (חריג אחד: נדחתה *אוטומטית* כי דיווחה דור 5 ומטה. היא משלימה את החסר.)
//   • נדחתה ידנית (עם סיבה או בלי) או בגלל סדר דורות שגוי — נעולה לגמרי. רק המשרד
//     מתקן. דחייה ידנית מוחקת את deep_review_reason (StatusControl, העץ החדש),
//     ולכן רק סיבת "פחות משבעה דורות" שכתבה המערכת פותחת עריכה.
//   • התיקון נכנס מיד. נגעה באחד מחמשת הדורות הראשונים → בדיקה מעמיקה.
//     לא נגעה → ממתין לאישור (בתנאי שהשער הרגיל עובר: הקובץ המאושר, דילוג, שבעה דורות).
//
// ⚠️ קובץ אחד לכל המסכים והנתיבים: האזור האישי, טפסי הבקשה, קישור התיקון.
// ─────────────────────────────────────────────────────────────────────────────
import { normalizeName } from './lineageChainDiff'
import { EARLY_DEPTH } from './lineageDeviation'
import { isTooFewReason } from './minGenerations'
import { isOutOfRefReason, OUT_OF_REF_FAMILY_TEXT } from './outOfRefReason'
import { addsSpouseOnly } from './lineageSpouse'

/**
 * 🔴 17.12 (שלמה: "תשחרר את המשפחות שננעלו לפני התיקון"): משפחה ששמרה תיקון לפני #1073
 * קיבלה סיבת "בדיקה מעמיקה", והטריגר beneficiary_keep_rejected החזיר אותה לנדחה עם
 * נוסח "מחוץ לקובץ" של הצומת. בלי הסיבה האוטומטית היא נראתה כדחייה ידנית — נעולה,
 * וגם נחסמה בכניסה לקו החגים. נוסח הדחייה הזה נכתב רק בדחייה האוטומטית (הצומת או
 * המשפחה) ולעולם לא בדחייה של המשרד, ולכן גם הוא מסמן דחייה אוטומטית.
 */
function isOutOfRefFamilyText(rejectionReason: string | null | undefined): boolean {
  return String(rejectionReason ?? '').trim() === OUT_OF_REF_FAMILY_TEXT
}

function autoRejectReason(reason: string | null | undefined, rejectionReason: string | null | undefined): boolean {
  return isTooFewReason(reason) || isOutOfRefReason(reason) || isOutOfRefFamilyText(rejectionReason)
}

/** האם המשפחה רשאית לתקן כעת את סדר הדורות שלה. */
export function familyCanEditLineage(status: string | null | undefined, reason?: string | null, rejectionReason?: string | null): boolean {
  return status === 'pending' || status === 'deep_review' || (status === 'rejected' && autoRejectReason(reason, rejectionReason))
}

/**
 * 🔴 15.12 (שלמה): נדחה *אוטומטית* — פחות משבעה דורות, או סדר דורות שעובר בדור 2–5
 * שאינו בקובץ המאושר. המשפחה מתקנת בעצמה (גם באזור האישי). כל דחייה אחרת היא ידנית
 * (המשרד, או יחד עם דור שהמשרד דחה) — נעולה, והמשפחה רואה רק את הסיבה.
 */
export function isAutoRejection(status: string | null | undefined, reason?: string | null, rejectionReason?: string | null): boolean {
  return status === 'rejected' && autoRejectReason(reason, rejectionReason)
}

/** ההודעה למשפחה כשהעריכה נעולה. */
export function familyEditLockedMessage(status: string | null | undefined): string {
  return status === 'approved'
    ? 'סדר הדורות שלכם כבר אושר במערכת, ולכן לא ניתן לשנות אותו. לכל שינוי יש לפנות למשרד.'
    : 'לא ניתן לשנות כעת את סדר הדורות. לכל שינוי יש לפנות למשרד.'
}

/**
 * קידומת הסיבה כשהמשפחה שינתה את אחד מחמשת הדורות הראשונים.
 * ⚠️ אינה "אוטומטית" (isAutoDeepReason): הבדיקה החוזרת לא משחררת אותה, רק מנהל.
 */
export const FAMILY_EARLY_EDIT_PREFIX = 'המשפחה שינתה בעצמה את חמשת הדורות הראשונים'

export function isFamilyEarlyEditReason(reason: string | null | undefined): boolean {
  return String(reason ?? '').trim().startsWith(FAMILY_EARLY_EDIT_PREFIX)
}

export function familyEarlyEditReason(generation: number, extra?: string | null): string {
  return `${FAMILY_EARLY_EDIT_PREFIX} (דור ${generation}), נדרשת בדיקת מנהל${extra ? ` · ${extra}` : ''}`
}

type Row = { generation?: unknown; name?: unknown; relation?: unknown }

function early(chain: unknown): Map<number, { name: string; relation: string | null }> {
  const out = new Map<number, { name: string; relation: string | null }>()
  if (!Array.isArray(chain)) return out
  for (const r of chain as Row[]) {
    const g = Number(r?.generation)
    if (!Number.isInteger(g) || g < 2 || g > EARLY_DEPTH) continue
    const rel = r?.relation === 'son' || r?.relation === 'son_in_law' ? String(r.relation) : null
    out.set(g, { name: normalizeName(String(r?.name ?? '')), relation: rel })
  }
  return out
}

/**
 * הדור הראשון (2–5) שהתיקון שינה, או null כשחמשת הדורות הראשונים נשארו כמו שהיו.
 * before = השרשרת השמורה לפני התיקון · after = השרשרת שהעץ בנה אחרי ההחלה ·
 * submitted = מה שהמשפחה שלחה (לסימון בן/חתן שלא נכתב לצומת משותף).
 * דור 1 (החתם סופר) קבוע ואינו נבדק. בן/חתן נחשב שינוי רק כששני הצדדים סימנו.
 */
export function earlyGenerationsTouched(before: unknown, after: unknown, submitted?: unknown): number | null {
  const b = early(before)
  const a = early(after)
  const s = early(submitted)
  for (let g = 2; g <= EARLY_DEPTH; g++) {
    const x = b.get(g)
    const y = a.get(g)
    if (!x && !y) continue
    if (!x || !y) return g
    // 🔴 17.12: הוספת שם בן/בת זוג בלבד אינה שינוי ייחוס (lib/lineageSpouse)
    if (x.name !== y.name && !addsSpouseOnly(x.name, y.name)) return g
    const want = s.get(g)?.relation ?? y.relation
    if (x.relation && want && x.relation !== want) return g
  }
  return null
}

/**
 * 🔴 שם המשפחה בדור האחרון של השרשרת — "שלמה ושרה ניימאן", כמו בהרשמה.
 * אחד לכל המסכים: האזור האישי, הטפסים וקישור התיקון. (עד 15.12 הקישור הציג
 * "ניימאן שרה", ובתיקון נוצר צומת חדש בשם הזה.)
 */
export function familyChainSelfName(b: { full_name?: string | null; spouse_name?: string | null; family_name?: string | null; marital_status?: string | null } | null | undefined): string {
  if (!b) return ''
  const married = String(b.marital_status ?? '').startsWith('נשו')
  const given = married && b.spouse_name ? `${b.full_name ?? ''} ו${b.spouse_name}`.trim() : (b.full_name || '')
  return [given, b.family_name].filter(Boolean).join(' ').trim()
}
