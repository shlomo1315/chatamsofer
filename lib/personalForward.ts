// ─────────────────────────────────────────────────────────────────────────────
// תיבות עם חשבון Google משלהן — המערכת מתעלמת מהעותק שמגיע אליה.
//
// 🔴 02.12.2026: t@ קיבלה חשבון Google עצמאי, והמייל נקרא שם. ההפניה הקודמת
// לג'ימייל האישי של המנהל בוטלה לבקשתו ("שלא יגיע יותר"). העותק שמגיע
// למערכת דרך Resend אינו נשמר בדואר הנכנס ואינו מועבר לשום מקום.
//
// ⚠️ מייל שנשלח גם לתיבה אחרת שלנו (office@, y@ …) ממשיך לטיפול הרגיל —
// ההתעלמות חלה רק כש-t@ היא התיבה היחידה שלנו בנמענים הישירים.
// ─────────────────────────────────────────────────────────────────────────────

export const OWN_GOOGLE_MAILBOXES = new Set(['t@chasamsofer.info'])

const isOrg = (a: string) => /@(chasamsofer\.info|chasamsofer\.co\.il)$/i.test(a)

/** מחזיר את התיבה (t@...) כשהמייל מיועד רק לה מבין התיבות שלנו, אחרת null. */
export function ownMailboxOnlyHit(directRecipients: string[]): string | null {
  const org = directRecipients.map(a => a.toLowerCase().trim()).filter(isOrg)
  if (!org.length) return null
  const hit = org.find(a => OWN_GOOGLE_MAILBOXES.has(a))
  if (!hit) return null
  return org.every(a => OWN_GOOGLE_MAILBOXES.has(a)) ? hit : null
}
