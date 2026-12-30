import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, atIsraelHour, israelHour, nextAllowedSendTime } from './jewishCalendar'
import { getMaternityMessages } from './maternityPhoneMessages'
import { phoneCallConfigured, placeTtsCall } from './phoneCall'

// ─────────────────────────────────────────────────────────────────────────────
// 28.12 (מזכירות "עזר ליולדות"): אחרי שליחת שוברים במייל יוצאת שיחה אוטומטית
// שמודיעה שהשוברים במייל, ואיך לקבל אותם שוב בטלפון.
//
// 🔴 רק אחרי שהמייל יצא בפועל, ורק בשעות היום. שליחה בלילה, בשבת או בחג
//    נכנסת לתור המתוזמן (scheduled_emails) ויוצאת בבוקר המותר הבא.
// 🔴 לידה שקטה: אין שיחה. הנוסח מברך במזל טוב.
// ⚠️ שיחה אחת למשפחה ולא לכל מספר. שליחה חוזרת של אותם שוברים בתוך 12 שעות
//    אינה מוציאה שיחה נוספת.
// ⚠️ לעולם לא זורק: כשל בשיחה אינו פוגע בשליחת השוברים עצמה.
// כיבוי: MATERNITY_VOUCHER_CALL_DISABLED=1. הנוסח נערך במסך הודעות הטלפון של היולדות.
// ─────────────────────────────────────────────────────────────────────────────

export type VoucherName = 'card' | 'recovery'
export const VOUCHER_CALL_KIND = 'maternity_voucher_call'

const FROM_HOUR = 9
const TO_HOUR = 21
const REPEAT_MS = 12 * 3600_000
const RETRY_MS = 3600_000

/** המועד הקרוב שבו מותר לחייג: עכשיו אם מותר, אחרת הבוקר המותר הבא. */
export function nextCallTime(now: Date): Date {
  const h = israelHour(now)
  const base = h < FROM_HOUR ? atIsraelHour(now, FROM_HOUR)
    : h >= TO_HOUR ? atIsraelHour(addDays(now, 1), FROM_HOUR)
    : now
  return nextAllowedSendTime(base)
}

export function voucherCallText(template: string, vouchers: VoucherName[]): string {
  const card = vouchers.includes('card'), recovery = vouchers.includes('recovery')
  const phrase = card && recovery ? 'השוברים לבית ההחלמה ולכרטיס המזון נשלחו'
    : recovery ? 'השובר לבית ההחלמה נשלח' : 'השובר לכרטיס המזון נשלח'
  return template.replaceAll('{vouchers}', phrase)
}

type Phones = { phone?: string | null; spouse_phone?: string | null; phone2?: string | null }
type CallOutcome = { outcome: 'sent' | 'cancelled' | 'failed'; reason?: string }

const cleanVouchers = (v: unknown): VoucherName[] =>
  (['recovery', 'card'] as const).filter(k => Array.isArray(v) && v.includes(k))

/** מחייג למשפחה: מספר אחרי מספר, עד השיחה הראשונה שיצאה. */
async function callFamily(db: SupabaseClient, aidId: string, vouchers: VoucherName[]): Promise<CallOutcome> {
  if (!phoneCallConfigured()) return { outcome: 'cancelled', reason: 'שיחות יוצאות אינן מוגדרות' }
  const { data: aid } = await db.from('maternity_aids')
    .select('status, birth_type, beneficiary:beneficiaries(phone, spouse_phone, phone2)')
    .eq('id', aidId).maybeSingle()
  if (!aid) return { outcome: 'cancelled', reason: 'הרשומה נמחקה' }
  if (aid.status !== 'active') return { outcome: 'cancelled', reason: 'הלידה אינה מאושרת' }
  if ((aid.birth_type ?? 'live') === 'silent') return { outcome: 'cancelled', reason: 'לידה שקטה' }

  const ben = (Array.isArray(aid.beneficiary) ? aid.beneficiary[0] : aid.beneficiary) as Phones | null
  const phones = [...new Set([ben?.phone, ben?.spouse_phone, ben?.phone2]
    .map(p => String(p ?? '').replace(/\D/g, '')).filter(p => p.length >= 9))]
  if (!phones.length) return { outcome: 'cancelled', reason: 'אין מספר טלפון' }

  const text = voucherCallText((await getMaternityMessages()).voucher_call.text, vouchers)
  let last = ''
  for (const p of phones) {
    const c = await placeTtsCall(p, text)
    if (c.ok) return { outcome: 'sent' }
    if (c.notConfigured) return { outcome: 'cancelled', reason: 'שיחות יוצאות אינן מוגדרות' }
    last = c.error ?? 'החיוג נכשל'
  }
  return { outcome: 'failed', reason: last }
}

/** נקרא אחרי שמייל השוברים יצא בהצלחה. */
export async function notifyVouchersByPhone(
  db: SupabaseClient, aidId: string, vouchers: VoucherName[], toEmail: string, now = new Date(),
): Promise<void> {
  try {
    let names = cleanVouchers(vouchers)
    if (!names.length || process.env.MATERNITY_VOUCHER_CALL_DISABLED === '1' || !phoneCallConfigured()) return

    const { data: prev, error: readError } = await db.from('scheduled_emails')
      .select('status, sent_at, payload')
      .eq('kind', VOUCHER_CALL_KIND).eq('entity_table', 'maternity_aids').eq('entity_id', aidId)
      .maybeSingle()
    if (readError) throw new Error(readError.message)
    const before = cleanVouchers((prev?.payload as { vouchers?: unknown } | null)?.vouchers)
    if (prev?.status === 'sent' && prev.sent_at
      && now.getTime() - new Date(prev.sent_at).getTime() < REPEAT_MS
      && names.every(n => before.includes(n))) return
    // שיחה שעוד ממתינה לבוקר: מאחדים, כדי שתצא שיחה אחת על כל השוברים.
    if (prev?.status === 'pending') names = cleanVouchers([...before, ...names])

    const at = nextCallTime(now)
    const immediate = at.getTime() === now.getTime()
    // ⚠️ נרשם כ-sent לפני החיוג, כדי שה-worker השעתי לא יחייג במקביל לאותה משפחה.
    const { error } = await db.from('scheduled_emails').upsert({
      kind: VOUCHER_CALL_KIND, entity_table: 'maternity_aids', entity_id: aidId, to_email: toEmail,
      send_after: at.toISOString(), status: immediate ? 'sent' : 'pending',
      sent_at: immediate ? now.toISOString() : null,
      attempts: 0, last_error: null, payload: { vouchers: names }, updated_at: now.toISOString(),
    }, { onConflict: 'kind,entity_table,entity_id' })
    if (error) throw new Error(error.message)
    if (!immediate) return

    const r = await callFamily(db, aidId, names).catch((e): CallOutcome => ({ outcome: 'failed', reason: String(e) }))
    if (r.outcome === 'sent') return
    await db.from('scheduled_emails').update({
      status: r.outcome === 'failed' ? 'pending' : 'cancelled', sent_at: null,
      attempts: r.outcome === 'failed' ? 1 : 0, last_error: (r.reason ?? '').slice(0, 500),
      send_after: nextCallTime(new Date(now.getTime() + RETRY_MS)).toISOString(),
    }).eq('kind', VOUCHER_CALL_KIND).eq('entity_table', 'maternity_aids').eq('entity_id', aidId)
  } catch (e) {
    console.error('[voucher-call]', e instanceof Error ? e.message : e)
  }
}

/** ביצוע מתוך התור. מחוץ לשעות החיוג מוחזר מועד חדש, בלי לבזבז ניסיון. */
export async function runQueuedVoucherCall(
  db: SupabaseClient, job: { entity_id: string; payload: Record<string, unknown> }, now = new Date(),
): Promise<CallOutcome | { outcome: 'deferred'; until: Date }> {
  if (process.env.MATERNITY_VOUCHER_CALL_DISABLED === '1') return { outcome: 'cancelled', reason: 'השיחות כבויות' }
  const at = nextCallTime(now)
  if (at.getTime() !== now.getTime()) return { outcome: 'deferred', until: at }
  const names = cleanVouchers(job.payload?.vouchers)
  if (!names.length) return { outcome: 'cancelled', reason: 'לא צוין שובר' }
  return callFamily(db, job.entity_id, names)
}
