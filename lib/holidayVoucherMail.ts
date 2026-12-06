import type { SupabaseClient } from '@supabase/supabase-js'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { getLiveDistribution } from '@/lib/holidayDistributions'
import { loadDistInfo, sendVoucherMail } from '@/lib/voucherMail'
import { voucherTargetFor } from '@/lib/voucherMailJob'
import { resolveTestMode, recipientForTestMail } from '@/lib/holidayTestMode'
import { validateIsraeliId } from '@/lib/validation'
import { PASSPORT_MIN_DIGITS, digitsOnly, passportDigitsMatch, sameId } from '@/lib/idLookup'

// ─────────────────────────────────────────────────────────────────────────────
// שובר חלוקת חגים בתשובה למייל — תיבת החגים (c@chasamsofer.info).
//
// מי ששולח לתיבה מייל שהנושא שלו הוא רק ת"ז (כולל ספרת ביקורת) או מספר
// דרכון, מקבל בחזרה את השובר שלו כקובץ מצורף.
//
// 🔴 06.12 — החלטת שלמה: **בלי הגבלה**. השובר נשלח לכל כתובת ששלחה מייל
// עם ת"ז בנושא, גם אם אינה הכתובת הרשומה (מי שלא קיבל לכתובת הרשומה —
// שולח מכל כתובת ומקבל). ⚠️ הסיכון ידוע ונלקח: מי שיודע ת"ז של משפחה אחרת
// מקבל את השובר שלה; שיוך הכרטיס עדיין דורש את הטלפון הרשום + ת"ז.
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
  noMatch: 'לא נמצא שובר למספר הזהות שבנושא המייל. יש לכתוב בשורת הנושא את מספר הזהות בלבד (של הבעל או של האשה), כולל ספרת ביקורת, בלי שום דבר נוסף. ניתן לקבל את השובר גם בפקס, בשלוחת החגים מקש 4.',
  noDistribution: 'כרגע אין חלוקת חגים פעילה, ולכן אין שובר לשלוח.',
  notRegistered: 'לא נמצא רישום שלכם לחלוקת החגים הנוכחית.',
  noCenter: 'עדיין לא בחרתם מוקד חלוקה, ולכן אין עדיין שובר. בחירת המוקד נעשית בטלפון, בשלוחת החגים. אחרי הבחירה ניתן לשלוח מייל זה שוב ולקבל את השובר.',
} as const

/** 06.12: המשפחה לפי הת"ז/דרכון בלבד (בעל או אשה) — זו שרשומה ומאושרת בחלוקה. */
async function findOwnerById(db: SupabaseClient, distId: string, parsed: VoucherSubject): Promise<string | null> {
  const id = digitsOnly(parsed.value)
  if (!id) return null
  const { data } = await db.from('beneficiaries').select(BEN_COLS)
    .or(`id_number.ilike.%${id.replace(/^0+/, '')}%,spouse_id_number.ilike.%${id.replace(/^0+/, '')}%`).limit(20)
  const hit = (stored: string | null) => parsed.kind === 'id' ? sameId(stored, parsed.value) : passportDigitsMatch(stored, parsed.value)
  const owners = ((data ?? []) as BenRow[]).filter(r => hit(r.id_number) || hit(r.spouse_id_number))
  if (!owners.length) return null
  const { data: recs } = await db.from('distribution_recipients').select('beneficiary_id, approval_status')
    .eq('distribution_id', distId).in('beneficiary_id', owners.map(o => o.id))
  const approved = ((recs ?? []) as { beneficiary_id: string; approval_status: string | null }[]).filter(r => r.approval_status === 'approved')
  return approved.length === 1 ? approved[0].beneficiary_id : null
}

/** (לא בשימוש מ-06.12) מי במערכת שייך לכתובת הזו ולמספר הזה. רק התאמה של שניהם. */
export async function findOwner(db: SupabaseClient, fromEmail: string, parsed: VoucherSubject): Promise<string | null> {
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

  const benId = await findOwnerById(db, dist.id, parsed)
  if (!benId) { await reply(VOUCHER_MAIL_TEXT.noMatch); return true }

  const t = await voucherTargetFor(db, dist.id, benId)
  if (!t || !t.center) {
    await reply(t && !t.center ? VOUCHER_MAIL_TEXT.noCenter : VOUCHER_MAIL_TEXT.notRegistered)
    return true
  }

  // 🔴 מצב בדיקה: השובר *לעולם* אינו יוצא למשפחה. ראו lib/holidayTestMode.
  const testMode = resolveTestMode(dist as { test_mode?: boolean | null; test_email?: string | null })
  const to = recipientForTestMail(testMode, msg.fromEmail)
  if (!to) return true

  // 06.12: אותו מייל מכובד עם שני השוברים (צבעוני + שחור-לבן), לכתובת השולח.
  const res = await sendVoucherMail({
    to, recipientId: t.id, ben: t.ben, center: t.center, dist: await loadDistInfo(db, dist.id),
    subjectPrefix: testMode.active ? '[בדיקה] ' : '',
  })
  console.log(`[holiday-voucher-mail] ת"ז בנושא → שובר נשלח ל-${to === t.email ? 'כתובת רשומה' : 'כתובת אחרת'} (rec=${t.id}) ok=${res.ok}`)
  // 🔴 לא מסמנים במצב בדיקה, כמו בשליחה מהניהול. מסמנים "נשלח" רק אם עוד לא סומן.
  if (res.ok && !testMode.active) {
    await db.from('distribution_recipients')
      .update({ email_sent_at: new Date().toISOString(), email_error: null }).eq('id', t.id).is('email_sent_at', null)
  }
  if (!res.ok) {
    // שחרור הנעילה: retry של Resend או שליחה חוזרת ינסו שוב.
    await db.from('app_settings').delete().eq('key', lockKey)
    console.error('[holiday-voucher-mail] send failed:', res.error)
  }
  return true
}
