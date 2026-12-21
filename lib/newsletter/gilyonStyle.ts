import { buildGilyonHtml, escHtml } from '../gilyonotMail'
import { sanitizeMailHtml } from '../gilyonotRichHtml'
export { gilyonDesignOf, gilyonContent, type GilyonMarker } from './gilyonMarker'

// ─────────────────────────────────────────────────────────────────────────────
// ניוזלטר "בסגנון הגיליון": אותו עורך ואותו מבנה מייל כמו בגיליון השבועי
// (כותרת כחולה עם לוגו, גוף עשיר עם כפתורים ותמונות, פוטר).
//
// ⚠️ בלי מיגרציה: נשמר בעמודות הקיימות. content_mode = 'html', הגוף מהעורך
// ב-raw_html, ובמערך content רשומת סימון אחת עם העיצוב. מעבר לעורך הרגיל
// מנקה את הסימון.
// ─────────────────────────────────────────────────────────────────────────────

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')
/** אותו לוגו כמו בגיליון (הגיליון מפנה אליו דרך כתובת מעקב) */
export const GILYON_LOGO_URL = `${SITE}/logo-heichal-email.png`
/** הכותרת כשלא נכתבה כותרת בעיצוב */
export const GILYON_DEFAULT_TITLE = 'היכל החתם סופר'

/** טקסט מקדים נסתר (מוצג בתיבת הדואר לצד הנושא) */
function withPreheader(html: string, preheader: string): string {
  if (!preheader.trim()) return html
  const hidden = `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escHtml(preheader)}</div>`
  return html.replace(/<body[^>]*>/, m => m + hidden)
}

/** המייל המלא, בדיוק כמו בגיליון. הגוף מנוקה שוב לפני כל בנייה. */
export function buildGilyonCampaignHtml(o: {
  bodyHtml: string | null | undefined
  design: unknown
  preheader?: string | null
  unsubscribeUrl: string | null
  fromEmail?: string | null
  fromName?: string | null
}): string {
  const html = buildGilyonHtml({
    title: GILYON_DEFAULT_TITLE,
    parasha: '',
    bodyHtml: sanitizeMailHtml(o.bodyHtml ?? ''),
    design: o.design,
    unsubscribeUrl: o.unsubscribeUrl,
    senderEmail: o.fromEmail ?? null,
    senderName: o.fromName ?? null,
    logoUrl: GILYON_LOGO_URL,
    downloadUrl: null,
  })
  return withPreheader(html, o.preheader ?? '')
}
