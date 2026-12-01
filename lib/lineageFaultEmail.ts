// ─── הודעה למשפחות בבדיקה מעמיקה: התגלתה תקלה בסדר הדורות ─────────────────
// נשלח במרוכז מ-/api/admin/beneficiaries/lineage-fault-notice. הקישור זהה לזה
// של lineageOrderFixEmail (mode='order', 30 יום), רק הנוסח שונה.
//
// הנוסח נערך במסך (LineageFaultTemplate). אותה פונקציה בונה גם את התצוגה
// המקדימה וגם כל מייל שנשלח, כך שמה שרואים במסך הוא מה שיוצא.
// צד שרת בלבד (sanitize-html).

import { escapeHtml, shell } from './emailTemplates'
import { sanitizeMailHtml } from './gilyonotRichHtml'
import { CHAIN_TOKEN, DEFAULT_LINEAGE_FAULT_TEMPLATE, NAME_TOKEN, normalizeLineageFaultTemplate, type LineageFaultTemplate } from './lineageFaultNotice'
import { faultDetailHtml, type FaultDetail } from './lineageFaultDetail'
import { FIX_DEFAULT_SENDER } from './lineageFixSenders'

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// השדה בפסקה משלו (כך הוא בברירת המחדל ובעורך): מחליפים את כל הפסקה, כי הפירוט עצמו כולל טבלה ופסקאות
const CHAIN_PARA = new RegExp(`<p[^>]*>\\s*${escRe(CHAIN_TOKEN)}\\s*</p>`, 'g')

export function lineageFaultEmail(opts: {
  recipientName: string
  link: string
  template?: LineageFaultTemplate
  /** הפירוט האישי של המשפחה. בלי פירוט השדה נמחק מהגוף. */
  detail?: FaultDetail | null
}): { subject: string; html: string } {
  const t = normalizeLineageFaultTemplate(opts.template ?? DEFAULT_LINEAGE_FAULT_TEMPLATE)
  // ⚠️ קודם מנקים את ה-HTML מהעורך ורק אחר כך מציבים את השם (מנוטרל) והפירוט
  // (שנבנה מנוטרל), כדי ששם משפחה או שם דור לא יוכלו להכניס HTML.
  let body = sanitizeMailHtml(t.bodyHtml).split(NAME_TOKEN).join(escapeHtml(opts.recipientName))
  const detail = opts.detail ? faultDetailHtml(opts.detail) : ''
  if (detail && !body.includes(CHAIN_TOKEN)) body += detail // נוסח ישן ששמור במסד בלי השדה
  else body = body.replace(CHAIN_PARA, () => detail).split(CHAIN_TOKEN).join(detail)
  const html = `
    ${body}
    <div style="text-align:center;margin:0 0 18px;">
      <a href="${escapeHtml(opts.link)}" style="display:inline-block;background:#4f46e5;color:#fff;font-size:16px;font-weight:800;text-decoration:none;border-radius:12px;padding:14px 32px;">
        ${escapeHtml(t.buttonLabel)}
      </a>
    </div>
    ${t.note ? `<p style="margin:0;color:#94a3b8;font-size:12px;">${escapeHtml(t.note).replace(/\n/g, '<br>')}</p>` : ''}
    <p style="margin:10px 0 0;color:#cbd5e1;font-size:11px;">לשאלות על סדר הדורות אפשר להשיב למייל זה: <a href="mailto:${escapeHtml(FIX_DEFAULT_SENDER)}" style="color:#a5b4fc;text-decoration:none;">${escapeHtml(FIX_DEFAULT_SENDER)}</a></p>
  `
  return {
    subject: t.subject.split(NAME_TOKEN).join(opts.recipientName),
    html: shell({
      preheader: 'התגלתה תקלה בסדר הדורות הרשום אצלכם',
      accent: '#4f46e5',
      title: t.title,
      subtitle: 'איגוד צאצאי החתם סופר',
      body: html,
    }),
  }
}
