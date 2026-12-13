// ─────────────────────────────────────────────────────────────────────────────
// שחזור תשובות שאבדו (אוג'–13.12.2026) — החלקים הטהורים.
//
// 🔴 הרקע: Google Workspace מקטין את כתובת הנמען (office+mAbC@ → office+mabc@),
// והטוקנים הישנים היו base64url עם אותיות גדולות. האימות המדויק נכשל, והתשובה
// נחתה רק בתיבה הכללית ולא בכרטסת (תוקן קדימה ב-#1015). המודול הזה משמש את
// app/api/cron/restore-lost-replies כדי להחזיר את התשובות ההיסטוריות לרשומות
// שלהן, בשקט: בלי מיילים, בלי שינוי סטטוסים.
// ─────────────────────────────────────────────────────────────────────────────

/** סוגי התשובות שמשוחזרות (a/d — סיוע — מטופלים בנפרד ואינם כאן). */
export type RestoreKind = 'g' | 's' | 'm' | 'l'
export const RESTORE_KINDS: RestoreKind[] = ['g', 's', 'm', 'l']

/** תשובה שנשלחה לפני יותר מזה מסומנת כנקראה, כדי לא להציף את הצוות. */
export const READ_AFTER_DAYS = 14
/** חלון ההתאמה לרשומה שכבר נשמרה בזמן אמת (מסלולי הנפילה לפי שולח). */
export const DEDUPE_WINDOW_MIN = 30
/** תמונה קטנה מזה היא כמעט תמיד לוגו בחתימה, לא שובר שצולם. */
export const MIN_SCAN_BYTES = 15_000
/** אורך מרבי של גוף מכתב ברכה — כמו ב-lib/inboundGratitude. */
export const MAX_GRATITUDE_CHARS = 1500

/**
 * מחלץ סוג וטוקן מכתובת נמען (office+g<token>@...). הטוקן מוחזר באותיות קטנות,
 * כי כך Google מעביר אותו בכל מקרה — ההשוואה מול reply_tokens נעשית ב-lower().
 */
export function parseReplyAddress(addr: string | null | undefined): { kind: string; token: string } | null {
  const m = String(addr ?? '').match(/\+([gsmlad])([A-Za-z0-9_-]{8,64})@/i)
  if (!m) return null
  return { kind: m[1].toLowerCase(), token: m[2].toLowerCase() }
}

/** האם ההודעה נשלחה ע"י הצוות עצמו (העתק יוצא, ניסוי) — לא משחזרים. */
export function isOwnSender(email: string | null | undefined): boolean {
  return /@chasamsofer\.info\s*$/i.test(String(email ?? '').trim())
}

/** is_read לרשומה משוחזרת: ישנה (מעל 14 יום) ⇒ נקראה; חדשה ⇒ לא נקראה. */
export function restoredIsRead(sentAt: string | Date, now: Date = new Date(), days = READ_AFTER_DAYS): boolean {
  const t = new Date(sentAt).getTime()
  if (!Number.isFinite(t)) return true
  return now.getTime() - t > days * 86_400_000
}

/** האם שני זמנים קרובים מספיק כדי להיחשב אותה קליטה. */
export function withinWindow(a: string | Date, b: string | Date, minutes = DEDUPE_WINDOW_MIN): boolean {
  const ta = new Date(a).getTime(), tb = new Date(b).getTime()
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return false
  return Math.abs(ta - tb) <= minutes * 60_000
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type GmailPart = any

function decodeB64Url(data: string): string {
  return Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf-8')
}

/** החלק הראשון מסוג נתון, בחיפוש לעומק (multipart/alternative בתוך mixed וכו'). */
function findPart(part: GmailPart, mime: string): string | null {
  if (!part) return null
  // צירוף (יש לו שם קובץ) אינו גוף ההודעה, גם אם הוא text/plain
  if (part.mimeType === mime && part.body?.data && !part.filename) return decodeB64Url(part.body.data)
  for (const p of part.parts ?? []) {
    const hit = findPart(p, mime)
    if (hit !== null) return hit
  }
  return null
}

/**
 * גוף ההודעה כטקסט — כמו ב-webhook: text/plain אם יש בו תוכן, אחרת HTML מומר לטקסט.
 * `htmlToText` מוזרק כדי שהפונקציה תישאר טהורה ובדיקה.
 */
export function plainBodyFromPayload(payload: GmailPart, htmlToText: (html: string) => string): string {
  const plain = findPart(payload, 'text/plain')
  if (plain && plain.trim()) return plain
  const html = findPart(payload, 'text/html')
  return html ? htmlToText(html) : ''
}

/** כותרת מהודעת Gmail (לא רגיש לגודל אותיות). */
export function headerValue(payload: GmailPart, name: string): string {
  const h = (payload?.headers ?? []).find((x: { name?: string }) => String(x?.name ?? '').toLowerCase() === name.toLowerCase())
  return String(h?.value ?? '').trim()
}

/** שם התצוגה מכותרת From ("רחל כהן <a@b>" → "רחל כהן"). */
export function senderNameFromHeader(from: string): string | null {
  const s = String(from ?? '').trim()
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/)
  const name = (m ? m[1] : '').trim()
  if (name) return name
  const addr = s.match(/<([^>]+)>/)?.[1] ?? s
  return addr || null
}

export interface AttachmentMeta { filename: string; mimeType: string; size?: number; url?: string }

/** צירוף שנחשב "שובר שצולם" — תמונה בגודל ממשי (לא לוגו בחתימה). */
export function isScanImage(a: AttachmentMeta): boolean {
  return /^image\//i.test(a.mimeType ?? '') && (a.size ?? 0) >= MIN_SCAN_BYTES
}

/**
 * איחוד כמה תשובות של אותה לידה למכתב ברכה אחד (רשומה אחת ללידה).
 * בסדר כרונולוגי, בלי כפילויות זהות, עד MAX_GRATITUDE_CHARS — כדי שלא יאבד תוכן.
 */
export function mergeGratitudeBodies(bodies: string[], max = MAX_GRATITUDE_CHARS): string {
  const seen = new Set<string>()
  const parts: string[] = []
  for (const b of bodies) {
    const t = String(b ?? '').trim()
    if (!t || seen.has(t)) continue
    seen.add(t)
    parts.push(t)
  }
  return parts.join('\n\n').slice(0, max).trim()
}

/** מנקה סימוני כיווניות ורווחים שנשארים בקצוות אחרי חיתוך הציטוט ("תודה ‫"). */
export function cleanBody(s: string): string {
  return String(s ?? '').replace(/^[\s‎‏‪-‮⁦-⁩]+|[\s‎‏‪-‮⁦-⁩]+$/g, '')
}

/**
 * מפתח לאיחוד עותקים: Google עושה dual-delivery, ואותו מייל יושב באינדקס פעמיים
 * (שני מזהי Gmail, אותו נמען ואותה שנייה). משחזרים עותק אחד.
 */
export function copyKey(kind: string, token: string, sentAt: string | null | undefined): string {
  const t = new Date(String(sentAt ?? '')).getTime()
  return `${kind}:${token}:${Number.isFinite(t) ? Math.round(t / 1000) : String(sentAt)}`
}

/** קיצור בטוח לדוגמאות בדוח (בלי כתובות מייל וטלפונים). */
export function sampleText(s: string, n = 120): string {
  return String(s ?? '')
    .replace(/[^\s@<>]+@[^\s@<>]+/g, '[מייל]')
    .replace(/\d{7,}/g, '[מספר]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n)
}
