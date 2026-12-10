// ─────────────────────────────────────────────────────────────────────────────
// מייל הגיליון השבועי. HTML פשוט בטבלאות, כדי שייראה זהה ב-Gmail, ב-Outlook
// ובטלפון. אותה פונקציה בונה את התצוגה המקדימה, את מייל הניסיון ואת המייל לנמענים.
// ─────────────────────────────────────────────────────────────────────────────

import { DEFAULT_DESIGN, NAME_TOKEN, normalizeDesign } from './gilyonotDesign'
import { withHebrewYear } from './gilyonotYear'

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')

export const gilyonotUrls = {
  download: (token: string) => `${SITE}/api/gilyonot/d/${token}`,
  pixel: (token: string) => `${SITE}/api/gilyonot/o/${token}`,
  /** הלוגו שבראש המייל: נרשם כפתיחה ומפנה לתמונת הלוגו */
  logo: (token: string) => `${SITE}/api/gilyonot/o/${token}.png`,
  unsubscribe: (token: string) => `${SITE}/api/gilyonot/unsubscribe/${token}`,
  /** הסרה לנמען מרשימה חיצונית (לפי טוקן המשלוח): מכל הרשימות */
  optout: (token: string) => `${SITE}/api/gilyonot/optout/${token}`,
  signup: () => `${SITE}/gilyonot`,
  archive: () => `${SITE}/archive/gilyonot`,
}

export function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

// פסקאות מהטקסט החופשי של המנהל: שורה ריקה = פסקה חדשה, ירידת שורה = <br>.
function paragraphs(text: string): string {
  return text.trim().split(/\n\s*\n/).filter(Boolean)
    .map(p => `<p style="margin:0 0 14px;color:#334155;font-size:16px;line-height:1.8;">${escHtml(p.trim()).replace(/\n/g, '<br/>')}</p>`)
    .join('')
}

export function defaultSubject(title: string, parasha: string, date: Date = new Date()): string {
  return [title.trim() || 'גיליון היכל החתם סופר', withHebrewYear(parasha, date)].filter(Boolean).join(' · ')
}

/** טקסט קצר מהעיצוב (כותרת, פוטר): escape, וירידת שורה = <br>. */
const plain = (s: string) => escHtml(s.trim()).replace(/\n/g, '<br/>')

export function buildGilyonHtml(opts: {
  title: string
  parasha: string
  intro?: string | null
  /** גוף המייל מהעורך, אחרי sanitizeMailHtml בשרת. אם ריק, משתמשים ב-intro. */
  bodyHtml?: string | null
  design?: unknown
  name?: string | null
  /** קישור הורדה ישן (גיליונות שנשלחו לפני המעבר לקובץ מצורף). בלי קישור אין כפתור. */
  downloadUrl?: string | null
  unsubscribeUrl: string | null
  pixelUrl?: string | null
  /** כתובת הלוגו (עם מעקב פתיחה). כשהלוגו מוצג הוא מחליף את הפיקסל הנסתר. */
  logoUrl?: string | null
  /** כתובת השולח: מוצגת בשורת "להוסיף לאנשי הקשר", כדי שהגיליון לא ייפול לספאם. */
  senderEmail?: string | null
  senderName?: string | null
  /** תאריך הגיליון לחישוב השנה העברית בכותרת (ברירת מחדל: עכשיו). */
  date?: Date
}): string {
  const d = normalizeDesign(opts.design)
  const withName = (html: string) => html.split(NAME_TOKEN).join('')
  const body = opts.bodyHtml?.trim() ? withName(opts.bodyHtml) : (opts.intro?.trim() ? paragraphs(opts.intro) : '')
  const title = d.headerTitle.trim() || opts.title
  const sub = d.headerSub.trim() || withHebrewYear(opts.parasha, opts.date)
  const unsub = opts.unsubscribeUrl
    ? `להסרה מרשימת התפוצה <a href="${escHtml(opts.unsubscribeUrl)}" style="color:#64748b;">לחצו כאן</a>`
    : ''
  const contacts = opts.senderEmail
    ? `כדי שהגיליון יגיע תמיד לתיבה הראשית, <a href="${escHtml(`https://contacts.google.com/new?givenname=${encodeURIComponent(opts.senderName || '')}&email=${encodeURIComponent(opts.senderEmail)}`)}" style="color:#64748b;">להוסיף כתובת זו לאנשי הקשר שלכם</a> (<span dir="ltr" style="unicode-bidi:embed;">${escHtml(opts.senderEmail)}</span>).<br/>`
    : ''
  const showLogo = d.showLogo && !!opts.logoUrl
  const logo = showLogo
    ? `<img src="${escHtml(opts.logoUrl!)}" width="96" height="96" alt="היכל החתם סופר" style="display:block;margin:0 auto 12px;width:96px;height:96px;border:0;border-radius:14px;background:#ffffff;"/>`
    : ''
  const pixel = opts.pixelUrl && !showLogo ?`<img src="${escHtml(opts.pixelUrl)}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px;"/>` : ''
  const header = d.showHeader ? `<tr><td style="background:${d.headerColor};padding:26px 28px;text-align:center;">
${logo}
${d.kicker.trim() ? `<p style="margin:0;color:#dbeafe;font-size:13px;letter-spacing:.5px;">${plain(d.kicker)}</p>` : ''}
<h1 style="margin:8px 0 0;color:#ffffff;font-size:22px;line-height:1.4;">${plain(title)}</h1>
${sub.trim() ? `<p style="margin:6px 0 0;color:#eff6ff;font-size:16px;">${plain(sub)}</p>` : ''}
</td></tr>` : ''
  const logoRow = logo && !d.showHeader ? `<tr><td style="padding:24px 28px 0;text-align:center;">${logo}</td></tr>` : ''
  const button = opts.downloadUrl ?`<tr><td align="center" style="padding:8px 28px 30px;">
<a href="${escHtml(opts.downloadUrl)}" style="display:inline-block;background:${d.buttonColor};color:#ffffff;text-decoration:none;font-size:17px;font-weight:bold;padding:14px 34px;border-radius:10px;">${plain(d.buttonLabel.trim() || DEFAULT_DESIGN.buttonLabel)}</a>
</td></tr>` : ''


  return `<!DOCTYPE html>
<html dir="rtl" lang="he">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1.0"/>
<title>${escHtml(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background:${d.bgColor};font-family:Arial,'Heebo',sans-serif;direction:rtl;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${d.bgColor};padding:28px 12px;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0;">
${header}${logoRow}
<tr><td style="padding:28px 28px 8px;text-align:right;">
${body}
</td></tr>
${button}
<tr><td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 28px;text-align:center;color:#64748b;font-size:12px;line-height:1.7;">
${d.footerText.trim() ? `${plain(d.footerText)}<br/>` : ''}${contacts}${unsub}
</td></tr>
</table>
${pixel}
</td></tr>
</table>
</body>
</html>`
}

const NEW_AUTO_TITLE = 'גיליון היכל החתם סופר'
const OLD_AUTO_TITLES = ['גיליון החתם סופר', 'היכל החתם סופר']

/** נושא שנוצר אוטומטית עם שם ישן ("גיליון החתם סופר · ..." או "היכל החתם סופר · ...") מיושר לשם הנוכחי. נושא ידני נשאר. */
export function syncAutoSubject(subject: string | null | undefined, parasha: string): string | null | undefined {
  if (!subject) return subject
  for (const old of OLD_AUTO_TITLES) {
    const prefix = `${old} · `
    if (!subject.startsWith(prefix)) continue
    const rest = subject.slice(prefix.length)
    if (parasha && !rest.startsWith(parasha)) return subject
    return `${NEW_AUTO_TITLE} · ${rest}`
  }
  return subject
}
