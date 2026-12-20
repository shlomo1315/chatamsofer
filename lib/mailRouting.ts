import { departmentByEmail, DEPARTMENTS, INBOX10_PUBLIC_EMAIL } from './departments'

// ─────────────────────────────────────────────────────────────────────────────
// לאיזו תיבה שייך מייל נכנס.
//
// הכלל המרכזי: התיבה נקבעת לפי נמען *ישיר* (To / Delivered-To), לא לפי Cc.
// בלי זה, מייל שנשלח לתיבה 10 ובו office ב-Cc — או אפילו office שנשרך
// משרשור תגובות קודם — היה נכנס ל-office, ומשתמשים ראו דואר של מחלקה אחרת.
// ─────────────────────────────────────────────────────────────────────────────

export interface RouteInput {
  /** נמענים ישירים, לפי סדר אמינות: Delivered-To, X-Original-To, envelope, To */
  direct: string[]
  /** נמענים ב-Cc — נחשבים רק אם אין אף נמען ישיר מוכר */
  cc?: string[]
  /** האם הנושא זוהה כבקשה (לידה/הלוואה/סיוע) */
  isRequest?: boolean
  /** נפילה-לאחור אחרונה: ה-to של ה-envelope */
  envelopeTo?: string
  /**
   * 🔴 כתובות התיבות שהמנהל הוסיף בהגדרות.
   *
   * ⚠️ departmentByEmail מכיר רק את המחלקות הקבועות. בלי הרשימה הזו
   * מייל ל-m@chasamsofer.info לא זוהה כתיבה, נפל לכלל "הגיע דרך
   * ה-copy" — ונענה מ-office@. הפונה שלח לתיבה אחת וקיבל מענה מאחרת.
   */
  customEmails?: string[]
}

/** האם הכתובת היא תיבה מוכרת — קבועה או מותאמת. */
function knownBox(addr: string, custom?: string[]): string | null {
  const dep = departmentByEmail(addr)
  if (dep) return dep.email
  const a = addr.toLowerCase().trim()
  return (custom ?? []).some(c => c.toLowerCase().trim() === a) ? a : null
}

/**
 * ⏳ כינויים זמניים: כתובת שכל הדואר שלה נכנס לתיבה אחרת.
 *
 * s@ → יריד (09.10, לבקשת המשתמש): פניות היריד הגיעו ל-s@ ונשמרו
 * "יתומות" בלי תיבה, ואיש לא ראה אותן. ⚠️ זמני — להסיר כשמסתיים
 * הטיפול בהזמנות היריד.
 */
const TEMP_ALIASES: Record<string, string> = {
  's@chasamsofer.info': 'yerid@chasamsofer.info',
}
/**
 * כינויים קבועים: הכתובת הציבורית החדשה של תיבה ששמה שונה בגוגל, מול הכתובת
 * שתחתיה היא שמורה במסד (היסטוריה, הרשאות, ספירות).
 */
const PERMANENT_ALIASES: Record<string, string> = {
  [INBOX10_PUBLIC_EMAIL]: DEPARTMENTS.inbox10.email,
}
export function applyAlias(addr: string): string {
  const a = addr.toLowerCase().trim()
  return TEMP_ALIASES[a] ?? PERMANENT_ALIASES[a] ?? addr
}

const ORG_DOMAIN = '@chasamsofer.info'
const COPY_SUBDOMAIN = '.chasamsofer.info'   // כתובת ה-copy של Google dual-delivery

/**
 * כל התיבות המוכרות שהמייל הופנה אליהן — לפי סדר עדיפות.
 *
 * 🔴 נדרש כי מייל אחד יכול להיות מופנה לכמה אגפים בבת אחת. resolveMailbox
 * מחזיר אחת בלבד (התיבה שבה ההודעה תישמר), אבל **המענה האוטומטי חייב
 * לצאת מכל אחת מהן**: מי ששלח ל-office ול-igud יחד קיבל את מענה האופיס
 * פעמיים — פעם לכל עותק של dual-delivery — במקום מענה מכל אגף.
 *
 * ⚠️ ישירים לפני Cc, ובלי כפילויות.
 */
export function resolveAllMailboxes(input: RouteInput): string[] {
  const direct = (input.direct ?? []).filter(Boolean).map(applyAlias)
  const cc = (input.cc ?? []).filter(Boolean).map(applyAlias)
  const seen = new Set<string>()
  const out: string[] = []
  for (const a of [...direct, ...cc]) {
    const box = knownBox(a, input.customEmails)
    if (!box) continue
    const key = box.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(box)
  }
  return out
}

export function resolveMailbox(input: RouteInput): string {
  const direct = (input.direct ?? []).filter(Boolean).map(applyAlias)
  const cc = (input.cc ?? []).filter(Boolean).map(applyAlias)
  const all = [...direct, ...cc]

  // (0) בקשה — תמיד לאיגוד, גם כשנשלחה ישירות לתיבת מחלקה (למשל y@) או
  //     הגיעה דרך כתובת ה-copy. המערכת שולפת ומטפלת בה בעצמה, ואין לה
  //     מקום בתיבה האישית של מחלקה.
  if (input.isRequest) return 'igud@chasamsofer.info'

  // (1) תיבה מוכרת בנמען ישיר — הקובע. Cc נבדק רק אם אין אף נמען ישיר מוכר.
  //
  // 🔴 תיבה *ייעודית* גוברת על office, גם כשהיא מופיעה אחריה ברשימה.
  //
  // ⚠️ office היא יעד ההעברה של שאר התיבות, ולכן היא נספחת ל-envelope
  // כמעט תמיד — גם כשהפונה כתב לאגף אחד בלבד. הסדר ב-received_for
  // שרירותי, וכשהיא הופיעה ראשונה היא "בלעה" את הפנייה: מייל שנשלח
  // ל-c@ בלבד נשמר תחת office, והמענה האוטומטי יצא ממשרד ראשי במקום
  // מעזר לחגים. לפונה זה נראה כאילו ההגדרות של האגף אינן עובדות.
  //
  // ⚠️ office עדיין נבחרת כשהיא התיבה המוכרת היחידה — ראו הבדיקה
  // ב-mailRouting.test.ts.
  const isGeneric = (a: string) => /^office@/i.test(a.trim())
  const pick = (list: string[]) =>
    list.find(a => knownBox(a, input.customEmails) && !isGeneric(a)) ??
    list.find(a => knownBox(a, input.customEmails))
  const knownDept = pick(direct) ?? pick(cc)
  if (knownDept) return knownDept

  // (3) כתובת ארגונית אמיתית שטרם הוגדרה כתיבה — נשמרת תחת עצמה,
  //     ולא נזרקת ל-office.
  const orgRecipient = all.find(a => a.endsWith(ORG_DOMAIN))
  if (orgRecipient) return orgRecipient

  // (4) הגיע רק דרך כתובת ה-copy של ה-subdomain, בלי נמען מקורי מזוהה —
  //     "משרד ראשי" כדי שלא יישאר יתום מחוץ לכל התיבות.
  if (all.some(a => a.endsWith(COPY_SUBDOMAIN))) return 'office@chasamsofer.info'

  return input.envelopeTo ?? ''
}
