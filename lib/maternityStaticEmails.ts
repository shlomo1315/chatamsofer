// ─────────────────────────────────────────────────────────────────────────────
// מיילי יולדות שהנוסח שלהם קבוע בקוד, ושנבנו בעבר בתוך קובצי route.
//
// ⚠️ הועברו לכאן כמו שהם, תו בתו, רק כדי שלשונית "מיילים אוטומטיים" תוכל
// להציג דוגמה מאותה תבנית שנשלחת (קובץ route ב-Next אינו רשאי לייצא
// פונקציות). אין כאן שינוי נוסח: הנתיבים קוראים לפונקציות האלה.
// ─────────────────────────────────────────────────────────────────────────────
import { shell, greetMrs } from './emailTemplates'
import { voucherLabel, type VoucherKind } from './maternityVoucherPrompt'

export interface StaticEmail { subject: string; html: string }

// ── שוברים מעודכנים (app/api/admin/maternity/send-vouchers) ──────────────────
export const UPDATED_VOUCHERS_SUBJECT = 'שוברים מעודכנים ליולדת — היכל החתם סופר'

export function updatedVouchersEmail(opts: {
  motherName: string
  kinds: VoucherKind[]
  validity: { card: string | null; recovery: string | null }
  days: number
  recoveryHome?: string | null
}): StaticEmail {
  const { motherName, kinds, validity, days } = opts
  // תאריכי התוקף — מודגשים גם במייל (כרטיס 6 שבועות · בית החלמה 5 שבועות).
  const untilP = (label: string, until: string | null) => until
    ? `<p style="margin:0 0 10px;color:#1e3a8a;font-size:15px;font-weight:900;">📅 ${label} <span style="font-size:17px;white-space:nowrap;">${until}</span></p>`
    : ''
  const untilHtml = [
    kinds.includes('card') ? untilP('כרטיס המזון בתוקף עד:', validity.card) : '',
    kinds.includes('recovery') ? untilP('יש לנצל את ימי ההבראה עד:', validity.recovery) : '',
  ].join('')

  const names = kinds.map(voucherLabel)
  const listHtml = names.map(n => `<li style="margin:4px 0;">${n}</li>`).join('')
  const body_ = `
    <p style="margin:0 0 14px;color:#0f172a;font-size:18px;font-weight:800;">שלום ${motherName},</p>
    <p style="margin:0 0 16px;color:#475569;font-size:15px;line-height:1.8;">
      פרטי הזכאות שלכם עודכנו. מצורפים השוברים המעודכנים:
    </p>
    <ul style="margin:0 0 16px;padding-inline-start:20px;color:#334155;font-size:15px;">${listHtml}</ul>
    ${untilHtml ? `<div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:10px;padding:12px 16px 2px;margin:0 0 16px;">${untilHtml}</div>` : ''}
    ${kinds.includes('recovery') ? `
    <div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:10px;padding:14px 16px;margin:0 0 16px;">
      <p style="margin:0;color:#3730a3;font-size:15px;font-weight:700;">ימי זכאות בבית ההחלמה: ${days} ימים</p>
      ${opts.recoveryHome ? `<p style="margin:6px 0 0;color:#4338ca;font-size:13px;">בית החלמה: ${opts.recoveryHome}</p>` : ''}
    </div>` : ''}
    <p style="margin:0;color:#64748b;font-size:13px;">נא להציג את השוברים המעודכנים בעת ההגעה. לבירורים ניתן לפנות למזכירות היכל החתם סופר.</p>
  `
  const html = shell({
    preheader: `שוברים מעודכנים — ${names.join(' · ')}`,
    accent: '#4f46e5', title: 'שוברים מעודכנים', subtitle: 'אגף עזר ליולדות · היכל החתם סופר', body: body_,
  })
  return { subject: UPDATED_VOUCHERS_SUBJECT, html }
}

// ── שוברים שהתבקשו בשלוחת היולדות (lib/maternityVouchersFor) ─────────────────
export function requestedVouchersEmail(opts: {
  motherName: string
  kinds: VoucherKind[]
  validity: { card: string | null; recovery: string | null }
  /** לידה שקטה — ⚠️ בלי המילה "יולדת" ובלי ברכות. */
  silent?: boolean
}): StaticEmail {
  const items = opts.kinds.map(k => {
    const until = opts.validity[k]
    return `<li style="margin:4px 0;"><b>${voucherLabel(k)}</b>${until ? ` — בתוקף עד ${esc(until)}` : ''}</li>`
  }).join('')
  const body = `
    <p style="margin:0 0 14px;color:#0f172a;font-size:18px;font-weight:800;">שלום ${esc(opts.motherName)},</p>
    <p style="margin:0 0 16px;color:#475569;font-size:15px;line-height:1.8;">לבקשתכם במערכת הטלפונית, מצורפים השוברים שלכם:</p>
    <ul style="margin:0 0 16px;padding-inline-start:20px;color:#334155;font-size:15px;">${items}</ul>
    <p style="margin:0;color:#64748b;font-size:13px;">יש להדפיס את השוברים ולהציגם בעת ההגעה. לבירורים ניתן לפנות למזכירות היכל החתם סופר.</p>
  `
  const html = shell({
    preheader: 'השוברים שביקשתם מצורפים', accent: '#4f46e5', title: 'השוברים שלכם',
    subtitle: opts.silent ? 'היכל החתם סופר' : 'אגף עזר ליולדות · היכל החתם סופר', body,
  })
  return { subject: 'השוברים שביקשתם — היכל החתם סופר', html }
}

// ── תאריך התוקף של השוברים (app/api/cron/resend-validity-vouchers) ───────────
export const VALIDITY_VOUCHERS_SUBJECT = 'תאריך התוקף של השוברים שלכם — היכל החתם סופר'

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

export function validityVouchersEmail(opts: {
  familyName?: string | null
  motherName?: string | null
  card: boolean
  recovery: boolean
  validity: { card: string | null; recovery: string | null }
  /** בדיוק שובר אחד מצורף (בלי דף ההנחיות) — הנוסח ביחיד. */
  one: boolean
}): StaticEmail {
  const { card, recovery, validity, one } = opts
  const line = (label: string, until: string | null) => until
    ? `<p style="margin:0 0 10px;color:#1e3a8a;font-size:15px;font-weight:900;">📅 ${label} <span style="font-size:17px;white-space:nowrap;">${esc(until)}</span></p>`
    : ''
  const untilHtml = (card ? line('כרטיס המזון בתוקף עד:', validity.card) : '') + (recovery ? line('יש לנצל את ימי ההבראה עד:', validity.recovery) : '')
  const body = `
        <p style="margin:0 0 14px;color:#0f172a;font-size:18px;font-weight:800;">${greetMrs(opts.familyName, opts.motherName)}</p>
        <p style="margin:0 0 16px;color:#475569;font-size:15px;line-height:1.8;">
          לנוחותכם, ${one ? 'מצורף שוב השובר שלכם' : 'מצורפים שוב השוברים שלכם'} — וכעת מופיע ${one ? 'בו' : 'בהם'} במפורש התאריך שעד אליו יש לנצל את ההטבה:
        </p>
        ${untilHtml ? `<div style="background:#fef3c7;border:2px solid #f59e0b;border-radius:10px;padding:12px 16px 2px;margin:0 0 16px;">${untilHtml}</div>` : ''}
        <p style="margin:0 0 8px;color:#334155;font-size:14px;line-height:1.8;">
          אין שינוי בזכאות שלכם — ${one ? 'זהו אותו שובר' : 'אלו אותם שוברים'}, בתוספת תאריך התוקף. ניתן להציג את ${one ? 'השובר המצורף או את השובר הקודם' : 'השוברים המצורפים או את הקודמים'}.
        </p>
        <p style="margin:0;color:#64748b;font-size:13px;">לבירורים ניתן לפנות למזכירות היכל החתם סופר.</p>
      `
  const html = shell({
    preheader: 'תאריך התוקף של ההטבה מופיע כעת בשובר',
    accent: '#db2777', title: 'תאריך התוקף של השוברים', subtitle: 'אגף עזר ליולדות · היכל החתם סופר', body,
  })
  return { subject: VALIDITY_VOUCHERS_SUBJECT, html }
}

// ── עדכון שובר הבראה (lib/sendRecoveryVoucher) ──────────────────────────────
export function recoveryVoucherUpdateEmail(opts: {
  motherName: string
  days: number
  recoveryHome?: string | null
  recoveryUntil?: string | null
}): StaticEmail {
  const { motherName, days, recoveryUntil } = opts
  const body = `
    <p style="margin:0 0 14px;color:#0f172a;font-size:18px;font-weight:800;">שלום ${motherName},</p>
    <p style="margin:0 0 16px;color:#475569;font-size:15px;line-height:1.8;">
      ימי הזכאות שלכם בבית ההחלמה עודכנו. מצורף שובר הבראה <strong>מעודכן</strong>.
    </p>
    <div style="background:#eef2ff;border:1px solid #c7d2fe;border-radius:10px;padding:14px 16px;margin:0 0 16px;">
      <p style="margin:0;color:#3730a3;font-size:15px;font-weight:700;">ימי זכאות בבית ההחלמה: ${days} ימים</p>
      ${opts.recoveryHome ? `<p style="margin:6px 0 0;color:#4338ca;font-size:13px;">בית החלמה: ${opts.recoveryHome}</p>` : ''}
      ${recoveryUntil ? `<p style="margin:10px 0 0;color:#1e3a8a;font-size:15px;font-weight:900;">📅 יש לנצל את ימי ההבראה עד: <span style="font-size:17px;white-space:nowrap;">${recoveryUntil}</span></p>` : ''}
    </div>
    <p style="margin:0;color:#64748b;font-size:13px;">נא להציג את השובר המעודכן בעת ההגעה לבית ההחלמה. לבירורים ניתן לפנות למזכירות היכל החתם סופר.</p>
  `
  const html = shell({
    preheader: `שובר ההבראה עודכן — ${days} ימי זכאות`,
    accent: '#4f46e5', title: 'שובר הבראה מעודכן', subtitle: 'אגף עזר ליולדות · היכל החתם סופר', body,
  })
  return { subject: 'עדכון שובר הבראה ליולדת — היכל החתם סופר', html }
}

// ── מלאי כרטיסים נמוך (lib/cardStockAlert) ──────────────────────────────────
export function lowStockEmail(balance: number, threshold: number): StaticEmail {
  return {
    subject: `⚠️ מלאי כרטיסי מזון נמוך — נותרו ${balance} כרטיסים`,
    html: `<!doctype html><html dir="rtl" lang="he"><head><meta charset="utf-8"/><link rel="preconnect" href="https://fonts.googleapis.com"/><link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;500;700;900&display=swap" rel="stylesheet"/></head><body style="margin:0;background:#f1f5f9;font-family:'Heebo',Arial,sans-serif;padding:24px;direction:rtl;text-align:right">
    <div style="max-width:520px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;direction:rtl;text-align:right">
      <div style="background:#f43f5e;color:#fff;padding:20px 24px;text-align:right">
        <div style="font-size:18px;font-weight:700">⚠️ מלאי כרטיסי מזון נמוך</div>
      </div>
      <div style="padding:24px;color:#334155;font-size:15px;line-height:1.7;text-align:right">
        <p style="margin:0 0 12px">שלום,</p>
        <p style="margin:0 0 12px">מלאי כרטיסי המזון לחלוקה ליולדות ירד ל־<strong style="color:#f43f5e;font-size:18px">${balance} כרטיסים</strong> (סף ההתראה: ${threshold}).</p>
        <p style="margin:0 0 12px">מומלץ להוסיף מלאי חדש כדי שיולדות שיאושרו יקבלו את שובר הכרטיס באופן מיידי. יולדות שיאושרו ללא מלאי ייכנסו לרשימת המתנה ויקבלו את השובר אוטומטית ברגע שיתחדש המלאי.</p>
        <div style="margin-top:20px;padding:14px;background:#fff1f2;border:1px solid #fecdd3;border-radius:10px;color:#9f1239;font-size:14px;text-align:right">
          לניהול המלאי: מערכת הניהול → יולדות → כרטיסי מזון יולדות → מוקדי מלאי פנימיים
        </div>
      </div>
      <div style="padding:16px 24px;background:#f8fafc;color:#94a3b8;font-size:12px;text-align:center">היכל החתם סופר · הודעה אוטומטית</div>
    </div>
  </body></html>`,
  }
}

// ── פריקת הכרטיסים לא רצה (lib/unloadExpired · checkUnloadFreshness) ─────────
export function unloadFailedEmail(last: string | null, dueCount: number | null): StaticEmail {
  return {
    subject: '🔴 פריקת כרטיסי יולדות לא רצה',
    html: `<div dir="rtl" style="font-family:'Heebo',Arial,sans-serif">
      <p>הפריקה האוטומטית של כרטיסי יולדות (בתום 6 שבועות) לא רצה בהצלחה מאז <b>${last ?? '(אין רישום)'}</b>.</p>
      <p>${dueCount ?? 0} תיקים ממתינים כרגע לפריקה.</p>
      <p>יש לבדוק את המשתנה <code>UNLOAD_EXPIRED_DISABLED</code> בהגדרות הפריסה, ואת מסך המלאי → פריקות.</p>
    </div>`,
  }
}

// ── חריגה בהתאמת טעינות (app/api/cron/maternity-load-audit) ─────────────────
export const LOAD_AUDIT_SUBJECT = '⚠️ התאמת טעינות יולדות: נמצאה חריגה'

export function loadAuditEmail(findings: { name: string; clientId: string; unknownTlushim: string[] }[]): StaticEmail {
  const html = `<div dir="rtl" style="font-family:Heebo,Arial,sans-serif"><h3>⚠️ נמצאו תלושים לא מוכרים בכרטיסי יולדות</h3><ul>${findings.map(f => `<li>${f.name} (נדרים ${f.clientId}): ${f.unknownTlushim.join(', ')}</li>`).join('')}</ul></div>`
  return { subject: LOAD_AUDIT_SUBJECT, html }
}
