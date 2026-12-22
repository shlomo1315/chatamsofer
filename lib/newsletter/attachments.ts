import type { SupabaseClient } from '@supabase/supabase-js'

// ─────────────────────────────────────────────────────────────────────────────
// קבצים מצורפים לקמפיין ניוזלטר (למשל גיליון PDF בהודעה מיוחדת למקבלי הגיליון).
//
// הקבצים נשמרים בדלי הפרטי documents, והרשימה בעמודה campaigns.attachments.
// בשליחה Resend מושך כל קובץ מקישור חתום, כמו בגיליונות: השרת לא מחזיק עותק
// של הקובץ לכל מייל. ⚠️ Batch API של Resend לא מקבל קבצים מצורפים, ולכן
// קמפיין עם קבצים נשלח מייל-מייל (lib/newsletter/sender.ts).
// ─────────────────────────────────────────────────────────────────────────────

export interface CampaignAttachment { path: string; name: string; size: number }

export const ATTACH_DIR = 'newsletter/attachments/'
export const MAX_FILE_MB = 25
/** מגבלת Resend: 40MB למייל אחרי base64 (גדל ב-33%), לכל הקבצים יחד */
export const RESEND_MAX_BYTES = 40 * 1024 * 1024
export const fitsInMail = (bytes: number) => Math.ceil(bytes * 4 / 3) <= RESEND_MAX_BYTES

export const ALLOWED_TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'image/jpeg': 'jpg',
  'image/png': 'png',
}

/** הקישור צריך להחזיק עד ש-Resend מושך את הקובץ, גם אם המייל נכנס אצלם לתור */
const LINK_TTL_SEC = 24 * 3600

/** קריאה בטוחה של העמודה (jsonb): רק רשומות תקינות שנמצאות בתיקיית הקבצים של הניוזלטר. */
export function parseAttachments(raw: unknown): CampaignAttachment[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((a): a is CampaignAttachment =>
    !!a && typeof a === 'object'
    && typeof (a as CampaignAttachment).path === 'string'
    && (a as CampaignAttachment).path.startsWith(ATTACH_DIR)
    && typeof (a as CampaignAttachment).name === 'string'
    && typeof (a as CampaignAttachment).size === 'number')
}

/** שם קובץ בטוח לכותרות המייל: בלי תווי בקרה ותווים ששוברים נתיב, עם הסיומת הנכונה. */
export function safeFileName(name: string, ext: string): string {
  const base = name.replace(/\.[^.]+$/, '')
    .replace(/[\u0000-\u001f\u007f"\\/:*?<>|]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 100)
  return `${base || 'קובץ'}.${ext}`
}

export const totalBytes = (atts: CampaignAttachment[]) => atts.reduce((n, a) => n + (a.size || 0), 0)

/** קישורים חתומים לכל הקבצים, בצורה ש-Resend מקבל. null אם אחד מהם לא נמצא באחסון. */
export async function attachmentLinks(db: SupabaseClient, atts: CampaignAttachment[]): Promise<{ filename: string; path: string }[] | null> {
  try {
    const links = await Promise.all(atts.map(async a => {
      const { data, error } = await db.storage.from('documents').createSignedUrl(a.path, LINK_TTL_SEC, { download: a.name })
      return error || !data?.signedUrl ? null : { filename: a.name, path: data.signedUrl }
    }))
    return links.every(Boolean) ? links as { filename: string; path: string }[] : null
  } catch {
    return null
  }
}

/** תוכן הקבצים עצמם (base64), למייל הבדיקה שיוצא דרך deliverMail. */
export async function attachmentContents(db: SupabaseClient, atts: CampaignAttachment[]): Promise<{ filename: string; mimeType: string; contentB64: string }[] | null> {
  const out: { filename: string; mimeType: string; contentB64: string }[] = []
  for (const a of atts) {
    const { data, error } = await db.storage.from('documents').download(a.path)
    if (error || !data) return null
    out.push({
      filename: a.name,
      mimeType: data.type || 'application/octet-stream',
      contentB64: Buffer.from(await data.arrayBuffer()).toString('base64'),
    })
  }
  return out
}
