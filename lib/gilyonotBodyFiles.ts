// ─────────────────────────────────────────────────────────────────────────────
// קבצים (PDF או Word) שנוספו כאלמנט בגוף מייל הגיליון.
//
// האלמנט הוא קישור עם data-file="<uuid>.<סיומת>". data-name הוא שם הקובץ, והטקסט הוא מה שכתוב על הכפתור.
// בלי data-name השם נגזר מהטקסט, בלי "לחצו כאן כדי להוריד את".
// גוף המייל הוא מקור האמת היחיד: כל קובץ שמופיע בו גם מצורף למייל בשם שנכתב,
// ומחיקת האלמנט מהעורך מסירה את הצרופה. לכן אין צורך בעמודה נוספת במסד.
// ─────────────────────────────────────────────────────────────────────────────

export const BODY_FILES_DIR = 'gilyonot/files/'
export const BODY_FILE_MAX_MB = 25
export const BODY_FILE_ACCEPT = '.pdf,.doc,.docx'
export const BODY_FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|docx?)$/
const DEFAULT_NAME = 'קובץ מצורף'

export interface BodyFile { id: string; path: string; filename: string }

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')

const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const toText = (html: string) => html.replace(/<[^>]+>/g, '')
  .replace(/&nbsp;|\u00a0/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')

/** השם שנכתב, נקי לשימוש כשם קובץ ועם הסיומת הנכונה. גרשיים (כמו בתשפ"ז) הופכים לגרשיים עבריים. */
export function bodyFileName(name: string, id: string): string {
  const ext = id.split('.').pop() ?? 'pdf'
  const base = name.replace(/"/g, '״').replace(/\.(pdf|docx?)\s*$/i, '')
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\\/:*?<>|]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 100)
  return `${base || DEFAULT_NAME}.${ext}`
}

/** קישור הורדה ציבורי: הנמען פותח אותו מהמייל בלי התחברות. */
export const bodyFileUrl = (id: string, filename: string) => `${SITE}/api/gilyonot/f/${id}?n=${encodeURIComponent(filename)}`

/** שם קובץ מתוך טקסט הכפתור: "לחצו כאן כדי להוריד את הכתבה" ⇒ "הכתבה". */
export function nameFromLabel(label: string): string {
  const text = label.replace(/\s+/g, ' ').trim()
  return text.replace(/^(נא )?(לחצו|לחץ|ללחוץ) (כאן|פה)[\s,:-]*/, '').replace(/^(כדי )?(להוריד( את)?|להורדת|להורדה)(?=\s|$)[\s:-]*/, '').trim() || text
}

/** האלמנט שנכנס לעורך. label = מה שכתוב על הכפתור; בלעדיו כתוב עליו שם הקובץ. */
export function bodyFileHtml(id: string, name: string, label = ''): string {
  const fileName = bodyFileName(name, id).replace(/\.[^.]+$/, '')
  return `<p style="text-align:center"><a href="${escAttr(bodyFileUrl(id, bodyFileName(name, id)))}" data-file="${id}" data-name="${escAttr(fileName)}" style="display:block;margin:8px 0 14px;text-align:center;background-color:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;padding:12px 24px;border-radius:10px;font-weight:bold;text-decoration:none;">${escAttr(label.trim() || fileName)}</a></p><p><br></p>`
}

const FILE_LINK_RE = /<a\b[^>]*\bdata-file="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi

/** שם הקובץ של אלמנט: מה שנכתב בשדה השם, ובלעדיו לפי הטקסט. */
const elementFileName = (tag: string, inner: string, id: string) =>
  bodyFileName(toText(/^<a\b[^>]*\sdata-name="([^"]*)"/i.exec(tag)?.[1] ?? '').trim() || nameFromLabel(toText(inner)), id)

/** הקבצים שבגוף המייל, לפי הסדר. קובץ שמופיע פעמיים מצורף פעם אחת. */
export function bodyFiles(html: string | null | undefined): BodyFile[] {
  const out: BodyFile[] = []
  for (const [tag, id, inner] of (html ?? '').matchAll(FILE_LINK_RE)) {
    if (!BODY_FILE_ID_RE.test(id) || out.some(f => f.id === id)) continue
    out.push({ id, path: `${BODY_FILES_DIR}${id}`, filename: elementFileName(tag, inner, id) })
  }
  return out
}

/** מיישר את קישור ההורדה לשם שכתוב כרגע באלמנט (השם ניתן לעריכה חופשית בעורך). מקבל HTML אחרי sanitizeMailHtml. */
export function syncBodyFileLinks(html: string): string {
  return html.replace(FILE_LINK_RE, (m, id: string, inner: string) => {
    if (!BODY_FILE_ID_RE.test(id)) return m
    const text = toText(inner).trim()
    const href = escAttr(bodyFileUrl(id, elementFileName(m, inner, id)))
    const open = m.slice(0, m.indexOf('>') + 1).replace(/\shref="[^"]*"/i, '').replace(/^<a\b/i, () => `<a href="${href}"`)
    return `${open}${text ? inner : DEFAULT_NAME}</a>`
  })
}

/** בלי קבצים: לתבנית שמורה, כדי שקובץ של שבוע אחד לא יצורף לבד לגיליונות הבאים. */
export const stripBodyFiles = (html: string) => html
  .replace(/<p\b[^>]*>\s*<a\b[^>]*\bdata-file="[^"]*"[^>]*>(?:(?!<\/?p\b)[\s\S])*?<\/a>\s*<\/p>/gi, '')
  .replace(FILE_LINK_RE, '')

/** סוג הקובץ לפי התוכן עצמו, ולא לפי מה שהדפדפן מדווח (ב-Windows בלי Office הסוג של Word ריק). */
export function detectBodyFileType(name: string, head: Uint8Array): { ext: 'pdf' | 'doc' | 'docx'; mime: string } | null {
  const ext = /\.(pdf|docx?)$/i.exec(name)?.[1]?.toLowerCase()
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x)
  if (ext === 'pdf' && new TextDecoder('latin1').decode(head.slice(0, 1024)).includes('%PDF-')) return { ext, mime: 'application/pdf' }
  if (ext === 'docx' && starts(0x50, 0x4b, 0x03, 0x04)) return { ext, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
  if (ext === 'doc' && starts(0xd0, 0xcf, 0x11, 0xe0)) return { ext, mime: 'application/msword' }
  return null
}
