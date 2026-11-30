import type { SupabaseClient } from '@supabase/supabase-js'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { getLiveDistribution } from '@/lib/holidayDistributions'
import { holidayVoucherFor } from '@/lib/holidayVoucherFor'
import { resolveTestMode, recipientForTestMail } from '@/lib/holidayTestMode'
import { validateIsraeliId } from '@/lib/validation'
import { PASSPORT_MIN_DIGITS, digitsOnly, passportDigitsMatch, sameId } from '@/lib/idLookup'

// ─────────────────────────────────────────────────────────────────────────────
// שובר חלוקת חגים בתשובה למייל — תיבת החגים (c@chasamsofer.info).
//
// מי ששולח לתיבה מייל שהנושא שלו הוא רק ת"ז (כולל ספרת ביקורת) או מספר
// דרכון, מקבל בחזרה את השובר שלו כקובץ מצורף.
//
// 🔴 השובר נשלח רק אם כתובת השולח היא הכתובת הרשומה של המשפחה.
// השובר הוא מה שמביאים למוקד כדי לקבל את הכרטיס, ות"ז אינה סוד: בלי
// הבדיקה הזו כל מי שיודע ת"ז של משפחה אחרת היה מקבל את השובר שלה.
// 🔴 בכל כשל זיהוי נשלחת אותה הודעה, כדי שלא ניתן יהיה לברר דרך התיבה
// אם ת"ז מסוימת רשומה במערכת.
// ─────────────────────────────────────────────────────────────────────────────

export type VoucherSubject = { kind: 'id' | 'passport'; value: string }

/** האם הנושא הוא רק ת"ז או רק מספר דרכון. אחרת null (מייל רגיל לתיבה). */
export function parseVoucherSubject(subject: unknown): VoucherSubject | null {
  // סימני כיווניות (מעתיקים מטלפון) ורווחים בכל מקום בנושא.
  const s = String(subject ?? '').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\s]/g, '')
  if (!s) return null
  if (/^\d{1,9}$/.test(s)) return validateIsraeliId(s) ? { kind: 'id', value: s } : null
  if (/^[A-Za-z0-9-]{5,20}$/.test(s) && digitsOnly(s).replace(/^0+/, '').length >= PASSPORT_MIN_DIGITS) {
    return { kind: 'passport', value: s }
  }
  return null
}

const BEN_COLS = 'id, id_number, spouse_id_number, email'
interface BenRow { id: string; id_number: string | null; spouse_id_number: string | null; email: string | null }

const SUBJECT = 'שובר חלוקת חגים — היכל החתם סופר'

const page = (body: string) => `<!DOCTYPE html><html dir="rtl" lang="he"><head><meta charset="UTF-8"/></head>
<body style="direction:rtl;text-align:right;font-family:'Heebo',Arial,sans-serif;font-size:14px;line-height:1.7;color:#1e293b;">
<p>שלום וברכה,</p>
${body}
<p>בברכת חג כשר ושמח,<br/>איגוד הצאצאים · היכל החתם סופר</p>
</body></html>`

const esc = (v: string) => v.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!))

export const VOUCHER_MAIL_TEXT = {
  noMatch: 'לא ניתן לשלוח את השובר לכתובת זו. השובר נשלח רק לכתובת המייל הרשומה במערכת, ורק כשבנושא המייל מופיע מספר הזהות (כולל ספרת ביקורת) או מספר הדרכון של המשפחה. ניתן לקבל את השובר גם בפקס, בשלוחת החגים מקש 5.',
  noDistribution: 'כרגע אין חלוקת חגים פעילה, ולכן אין שובר לשלוח.',
  notRegistered: 'לא נמצא רישום שלכם לחלוקת החגים הנוכחית.',
  noCenter: 'עדיין לא בחרתם מוקד חלוקה, ולכן אין עדיין שובר. בחירת המוקד נעשית בטלפון, בשלוחת החגים. אחרי הבחירה ניתן לשלוח מייל זה שוב ולקבל את השובר.',
} as const

/** מי במערכת שייך לכתובת הזו ולמספר הזה. רק התאמה של שניהם. */
async function findOwner(db: SupabaseClient, fromEmail: string, parsed: VoucherSubject): Promise<string | null> {
  const from = fromEmail.trim().toLowerCase()
  if (!from) return null
  // ⚠️ ilike ולא eq: כתובות נשמרו באותיות גדולות. "_" בכתובת הוא תו כללי
  // ב-ilike, ולכן ההשוואה המדויקת נעשית כאן למטה.
  const { data } = await db.from('beneficiaries').select(BEN_COLS).ilike('email', from).limit(50)
  const rows = ((data ?? []) as BenRow[]).filter(r => (r.email ?? '').trim().toLowerCase() === from)
  const hit = (stored: string | null) => parsed.kind === 'id'
    ? sameId(stored, parsed.value)
    : passportDigitsMatch(stored, parsed.value)
  const owners = rows.filter(r => hit(r.id_number) || hit(r.spouse_id_number))
  // שתי משפחות עם אותה כתובת ואותו מספר: לא מנחשים.
  return owners.length === 1 ? owners[0].id : null
}

/**
 * מטפל במייל לתיבת החגים שהנושא שלו ת"ז או דרכון.
 * מחזיר true אם המייל טופל (נשלח שובר או הסבר), ואז אין לשלוח את המענה הכללי.
 */
export async function handleHolidayVoucherMail(
  db: SupabaseClient,
  msg: { fromEmail: string; subject: string; stableId: string },
): Promise<boolean> {
  const parsed = parseVoucherSubject(msg.subject)
  if (!parsed || !msg.fromEmail) return false

  // Resend שולח את אותו webhook יותר מפעם אחת — שובר אחד לכל מייל.
  // ⚠️ insert ולא upsert: ההתנגשות על המפתח היא הנעילה עצמה.
  const lockKey = `holiday_voucher_mail:${msg.stableId}`.slice(0, 200)
  const now = new Date().toISOString()
  const { error: lockErr } = await db.from('app_settings').insert({ key: lockKey, value: now, updated_at: now })
  if (lockErr) return true

  const reply = (text: string) => deliverMail(msg.fromEmail, SUBJECT, page(`<p>${text}</p>`), undefined, mailFor('holidays'))

  const dist = await getLiveDistribution()
  if (!dist) { await reply(VOUCHER_MAIL_TEXT.noDistribution); return true }

  const benId = await findOwner(db, msg.fromEmail, parsed)
  if (!benId) { await reply(VOUCHER_MAIL_TEXT.noMatch); return true }

  const v = await holidayVoucherFor(db, dist.id, benId)
  if (!v.ok) {
    await reply(v.reason === 'no_center' ? VOUCHER_MAIL_TEXT.noCenter : VOUCHER_MAIL_TEXT.notRegistered)
    return true
  }

  // 🔴 מצב בדיקה: השובר *לעולם* אינו יוצא למשפחה. ראו lib/holidayTestMode.
  const testMode = resolveTestMode(dist as { test_mode?: boolean | null; test_email?: string | null })
  const to = recipientForTestMail(testMode, msg.fromEmail)
  if (!to) return true

  const c = v.center
  const html = page(`<p>מצורף שובר חלוקת החגים שלכם.</p>
<p><strong>מוקד החלוקה:</strong> ${esc(v.centerLabel)}
${c.hours ? `<br/><strong>ימים ושעות:</strong> ${esc(c.hours)}` : ''}
${c.address ? `<br/><strong>כתובת:</strong> ${esc(c.address)}` : ''}</p>
<p>יש להדפיס את השובר המצורף ולהביאו למוקד. אין אפשרות לקבל כרטיס ללא הצגת השובר.</p>`)
  const res = await deliverMail(
    to, testMode.active ? `[בדיקה · ${v.familyName}] ${SUBJECT}` : SUBJECT, html,
    [{ filename: 'שובר-חלוקת-חגים.pdf', mimeType: 'application/pdf', contentB64: Buffer.from(v.pdf).toString('base64') }],
    mailFor('holidays'),
  )
  // 🔴 לא מסמנים במצב בדיקה, כמו בשליחה מהניהול.
  if (res.ok && !testMode.active) {
    await db.from('distribution_recipients')
      .update({ email_sent_at: new Date().toISOString(), email_error: null }).eq('id', v.recipientId)
  }
  if (!res.ok) {
    // שחרור הנעילה: retry של Resend או שליחה חוזרת ינסו שוב.
    await db.from('app_settings').delete().eq('key', lockKey)
    console.error('[holiday-voucher-mail] send failed:', res.error)
  }
  return true
}
