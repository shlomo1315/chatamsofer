// ─────────────────────────────────────────────────────────────────────────────
// מייל השובר לכל משפחה (06.12, חנוכה תשפ"ז) — מכובד, אישי ומפורט:
//   "לכבוד משפחת …", ת"ז, הסכום, פרטי המוקד שנבחר, ובמסגרת אדומה מודגשת —
//   חובה להביא שובר מודפס. מצורפים שני שוברים: צבעוני ושחור-לבן.
//
// 🔴 מעקב: תמונה זעירה (פתיחה) וקישורי הורדה (הורדה) — דרך /api/track/voucher.
//    הקבצים המצורפים עצמם אינם ניתנים למעקב; ההורדה נמדדת רק מהקישור.
// ⚠️ HTML של מייל: טבלאות וסגנון בשורה בלבד — Gmail מוחק <style>.
// ─────────────────────────────────────────────────────────────────────────────
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildHolidayVoucher, holidayDistributionLabel, type HolidayVoucherData } from './holidayVoucher'
import { loadHolidayVoucherTexts } from './holidayVoucherTexts'
import { voucherFamilyName } from './voucherFamilyName'
import { deliverMail } from './sendMail'
import { mailFor } from './departments'
import { CARD_ACTIVATION_PHONE, cardStoresNoticeHtml } from './emailTemplates'
import { hebrewDate } from './maternityVoucher'

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')

export interface VoucherCenter { city: string; name: string; address: string | null; hours: string | null; phone?: string | null }
export interface VoucherBen {
  family_name: string | null; full_name: string | null; spouse_name?: string | null; gender?: string | null
  id_number?: string | null; spouse_id_number?: string | null
  phone?: string | null; phone2?: string | null; spouse_phone?: string | null
  email?: string | null
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
export const centerLabelOf = (c: VoucherCenter) => (c.city === c.name ? c.city : `${c.city} · ${c.name}`)
export const familyPhones = (b: VoucherBen | null | undefined) =>
  [...new Set([b?.phone, b?.phone2, b?.spouse_phone].map(p => String(p ?? '').trim()).filter(Boolean))]

export const trackOpenUrl = (recipientId: string) => `${SITE}/api/track/voucher/${recipientId}/open.gif`
export const trackDownloadUrl = (recipientId: string, v: 'color' | 'bw') => `${SITE}/api/track/voucher/${recipientId}/download?v=${v}`

export function voucherMailSubject(distLabel: string | null, familyName: string) {
  return `שובר ${distLabel || 'חלוקת החגים'} — ${familyName}`
}

export function voucherMailHtml(o: {
  recipientId: string; familyName: string; idNumber: string | null; amount: number | null
  distLabel: string | null; center: VoucherCenter
  /** תוקף הכרטיס להצגה — "כ״ו טבת תשפ״ז - 05.01.2027". */
  expiry?: string | null
}): string {
  const c = o.center
  const row = (label: string, value: string | null | undefined) => value ? `
    <tr><td style="padding:8px 14px;border-top:1px solid #e5e7eb;color:#64748b;font-size:13px;white-space:nowrap;vertical-align:top;">${label}</td>
        <td style="padding:8px 14px;border-top:1px solid #e5e7eb;color:#0f172a;font-size:15px;font-weight:700;">${esc(value)}</td></tr>` : ''
  return `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/></head>
<body style="margin:0;padding:0;background:#f6f3ec;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ec;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e7dfcc;direction:rtl;text-align:right;font-family:Heebo,Arial,sans-serif;">
  <tr><td style="background:#112551;padding:22px 26px;color:#ffffff;">
    <div style="font-size:12px;opacity:.85;">בס"ד</div>
    <div style="font-size:26px;font-weight:900;color:#fadb8c;margin-top:4px;">${esc(o.distLabel || 'חלוקת החגים')}</div>
    <div style="font-size:13px;opacity:.9;margin-top:2px;">איגוד הצאצאים שעל ידי היכל החתם סופר</div>
  </td></tr>
  <tr><td style="padding:24px 26px 6px;color:#1e293b;font-size:15px;line-height:1.8;">
    <div style="font-size:13px;color:#64748b;">לכבוד</div>
    <div style="font-size:21px;font-weight:900;color:#0f172a;">${esc(o.familyName)}</div>
    ${o.idNumber ? `<div style="font-size:13px;color:#64748b;">מספר זהות: <span dir="ltr">${esc(o.idNumber)}</span></div>` : ''}
    <p style="margin:16px 0 0;">שלום וברכה,</p>
    <p style="margin:6px 0 0;">אנו שמחים לבשר לכם כי אושרה זכאותכם ל${esc(o.distLabel || 'חלוקת החגים')}.</p>
    ${o.amount ? `<p style="margin:6px 0 0;">המענק בסך <strong>${o.amount.toLocaleString('he-IL')} ₪</strong>, ייטען על כרטיס שיימסר לכם במוקד החלוקה שבחרתם.</p>` : ''}
    <p style="margin:10px 0 0;color:#b91c1c;font-weight:800;">שימו לב! אין אפשרות לקחת כרטיס ממוקד אחר. המערכת מזהה זאת אוטומטית, ובמקרה כזה הכרטיס ייחסם והזכאות תבוטל.</p>
    ${o.expiry ? `<p style="margin:10px 0 0;">תוקף הכרטיס הינו עד לתאריך <strong>${esc(o.expiry)}</strong>.</p>` : ''}
  </td></tr>
  <tr><td style="padding:14px 26px 4px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:2px solid #112551;border-radius:12px;border-collapse:separate;overflow:hidden;">
      <tr><td colspan="2" style="background:#112551;color:#ffffff;padding:10px 14px;font-size:13px;">מוקד החלוקה שבחרתם</td></tr>
      <tr><td colspan="2" style="padding:10px 14px 6px;font-size:20px;font-weight:900;color:#112551;">${esc(centerLabelOf(c))}</td></tr>
      ${row('כתובת', c.address)}
      ${row('ימים ושעות', c.hours)}
    </table>
  </td></tr>
  <tr><td style="padding:16px 26px 4px;">
    <div style="border:3px solid #b91c1c;background:#fef2f2;border-radius:12px;padding:14px 16px;color:#7f1d1d;font-size:16px;line-height:1.7;">
      <div style="font-size:18px;font-weight:900;">⚠️ חובה להביא את השובר מודפס!</div>
      <div style="font-weight:700;">הכרטיס יימסר <u>אך ורק</u> בהצגת השובר המודפס במוקד. מי שיגיע ללא שובר מודפס — לא יקבל את הכרטיס.</div>
      <div style="margin-top:6px;">יש להגיע רק למוקד שבחרתם, ורק בימים ובשעות המפורטים לעיל. בשום אופן אין לבוא בימים ושעות אחרים — הדבר פוגע במשפחות המוקדים שפתחו את ביתם עבורכם בהתנדבות.</div>
    </div>
  </td></tr>
  <tr><td style="padding:16px 26px 4px;color:#1e293b;font-size:15px;line-height:1.8;">
    <div style="font-weight:800;">מצורפים למייל זה שני קבצים:</div>
    <div>• <strong>שובר צבעוני</strong> &nbsp;•&nbsp; <strong>שובר בשחור-לבן</strong> — מתאים במיוחד להדפסה במדפסת רגילה.</div>
    <div style="color:#475569;font-size:14px;">ניתן להדפיס כל אחד מהם — שניהם תקפים באותה מידה. אין צורך להדפיס את שניהם.</div>
  </td></tr>
  <tr><td style="padding:16px 26px 4px;">
    <div style="border:3px solid #c2410c;background:#fff7ed;border-radius:12px;padding:14px 16px;color:#7c2d12;font-size:16px;line-height:1.7;">
      <div style="font-size:18px;font-weight:900;">📞 חובה להפעיל את הכרטיס בטלפון!</div>
      <div style="font-weight:700;">לאחר קבלת הכרטיס במוקד — <u>חובה</u> להפעיל אותו בטלפון <span dir="ltr" style="unicode-bidi:embed;font-size:18px;">${CARD_ACTIVATION_PHONE}</span> שלוחה 1 ואחר כך מקש 1.</div>
      <div style="font-weight:900;font-size:17px;margin-top:4px;">כרטיס שלא הופעל — לא יעבוד, ולא ניתן יהיה לקנות בו.</div>
      <div style="margin-top:6px;">ההפעלה אפשרית <u>רק מהטלפון הרשום אצלנו</u>, עם מספר הזהות של הבעל או של האשה.</div>
    </div>
  </td></tr>
  <tr><td style="padding:16px 26px 0;">${cardStoresNoticeHtml()}</td></tr>
  <tr><td style="padding:16px 26px 4px;color:#1e293b;font-size:15px;line-height:1.8;">
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px 16px;">
      לשמיעת פרטי המוקד בטלפון — שלוחה 1 ואז מקש 2.<br/>
      <strong>לקבלת השובר שוב</strong> — שלחו מייל לכתובת <strong dir="ltr" style="unicode-bidi:embed;">c@chasamsofer.info</strong> ובשורת הנושא כתבו רק את מספר הזהות (כולל ספרת ביקורת). השובר יחזור אליכם בתוך מספר דקות.
    </div>
  </td></tr>
  <tr><td style="padding:20px 26px 24px;color:#1e293b;font-size:15px;line-height:1.8;">
    בברכת חנוכה שמח ומאיר,<br/><strong>איגוד הצאצאים שעל ידי היכל החתם סופר</strong>
  </td></tr>
</table>
</td></tr></table>
<img src="${trackOpenUrl(o.recipientId)}" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;"/>
</body></html>`
}

/** שני השוברים (צבעוני ושחור-לבן) מאותם נתונים. */
export async function buildVoucherPair(data: HolidayVoucherData) {
  const color = await buildHolidayVoucher(data, { color: true })
  const bw = await buildHolidayVoucher(data)
  return { color, bw }
}

export const voucherAttachments = (pair: { color: Uint8Array; bw: Uint8Array }) => [
  { filename: 'שובר-צבעוני.pdf', mimeType: 'application/pdf', contentB64: Buffer.from(pair.color).toString('base64') },
  { filename: 'שובר-שחור-לבן.pdf', mimeType: 'application/pdf', contentB64: Buffer.from(pair.bw).toString('base64') },
]

export interface DistInfo { label: string | null; amount: number | null; texts: HolidayVoucherData['texts']; expiry?: string | null }

/** '2027-01-05' ⇒ 'כ״ו טבת תשפ״ז - 05.01.2027'. */
export function expiryLabel(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''))
  if (!m) return null
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12))
  return `${hebrewDate(d)} - ${m[3]}.${m[2]}.${m[1]}`
}

export async function loadDistInfo(db: SupabaseClient, distributionId: string): Promise<DistInfo> {
  const { data } = await db.from('distributions').select('name, year, amount_per_family, card_expiry').eq('id', distributionId).maybeSingle()
  const d = data as { name?: string | null; year?: string | null; amount_per_family?: number | string | null; card_expiry?: string | null } | null
  const amount = d?.amount_per_family != null ? Number(d.amount_per_family) : null
  return {
    label: holidayDistributionLabel(d?.name, d?.year),
    expiry: expiryLabel(d?.card_expiry),
    amount: Number.isFinite(amount) ? amount : null,
    texts: await loadHolidayVoucherTexts(db),
  }
}

export function voucherData(ben: VoucherBen | null, center: VoucherCenter, dist: DistInfo): HolidayVoucherData {
  return {
    familyName: voucherFamilyName(ben),
    centerLabel: centerLabelOf(center),
    centerAddress: center.address,
    centerHours: center.hours,
    centerPhone: null,
    distributionName: dist.label,
    amount: dist.amount,
    phones: familyPhones(ben),
    texts: dist.texts,
  }
}

/** שליחה אחת: בונה את שני השוברים ושולח. to — הנמען בפועל (בדיקה ⇒ כתובת המנהל). */
export async function sendVoucherMail(o: {
  to: string; recipientId: string; ben: VoucherBen | null; center: VoucherCenter; dist: DistInfo; subjectPrefix?: string
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  const data = voucherData(o.ben, o.center, o.dist)
  const pair = await buildVoucherPair(data)
  const html = voucherMailHtml({
    recipientId: o.recipientId, familyName: data.familyName, idNumber: (o.ben?.id_number ?? '').trim() || null,
    amount: o.dist.amount, distLabel: o.dist.label, center: o.center, expiry: o.dist.expiry ?? null,
  })
  return deliverMail(
    o.to, `${o.subjectPrefix ?? ''}${voucherMailSubject(o.dist.label, data.familyName)}`, html,
    voucherAttachments(pair), { ...mailFor('holidays'), gmailPriority: 'never', transactional: true },
  )
}
