import type { SupabaseClient } from '@supabase/supabase-js'
import { buildRecoveryVoucherOnly, voucherValidity } from './maternityVoucher'
import { recoveryDaysOf } from './maternity'
import { deliverMail } from './sendMail'
import { mailFor } from './departments'
import { notifyVouchersByPhone } from './maternityVoucherCall'
import { recoveryVoucherUpdateEmail } from './maternityStaticEmails'

// שליחה מחדש של שובר ההבראה המעודכן ליולדת — לאחר עדכון ידני של ימי הזכאות.
// פועל רק אם הלידה מאושרת (active), לידה רגילה (לא שקטה), ויש כתובת מייל.
// לא חוסם / לא זורק — מחזיר תוצאה, ובכישלון מדלג בשקט.
export async function sendRecoveryVoucherUpdate(
  admin: SupabaseClient,
  aidId: string,
): Promise<{ sent: boolean; reason?: string }> {
  const { data: aid } = await admin
    .from('maternity_aids')
    .select('id, status, birth_type, birth_date, six_weeks_end, eligibility_extended, recovery_end_override, recovery_home, is_twins, recovery_eligibility_days, voucher_serial, beneficiary:beneficiaries(email, full_name, family_name, spouse_name, spouse_id_number, id_number, address, city, phone, spouse_phone)')
    .eq('id', aidId)
    .maybeSingle()

  if (!aid) return { sent: false, reason: 'not-found' }
  if (aid.status !== 'active') return { sent: false, reason: 'not-approved' }
  if ((aid.birth_type ?? 'live') === 'silent') return { sent: false, reason: 'silent' }

  const ben = aid.beneficiary as {
    email?: string | null; full_name?: string | null; family_name?: string | null
    spouse_name?: string | null; spouse_id_number?: string | null; id_number?: string | null
    address?: string | null; city?: string | null; phone?: string | null; spouse_phone?: string | null
  } | null
  if (!ben?.email) return { sent: false, reason: 'no-email' }

  const motherName = [ben.family_name, ben.spouse_name || ben.full_name].filter(Boolean).join(' ') || (ben.full_name ?? '')
  const motherId = ben.spouse_id_number || ben.id_number
  const days = recoveryDaysOf({ recovery_eligibility_days: aid.recovery_eligibility_days, is_twins: aid.is_twins })

  const windowFields = {
    birthDate: aid.birth_date, sixWeeksEnd: aid.six_weeks_end,
    eligibilityExtended: aid.eligibility_extended, recoveryEndOverride: aid.recovery_end_override,
  }
  const recoveryUntil = voucherValidity(windowFields).recovery
  const attachments = await buildRecoveryVoucherOnly({
    motherName, motherId, address: ben.address, city: ben.city, phone: ben.phone, spousePhone: ben.spouse_phone,
    recoveryHome: aid.recovery_home, recoveryDays: days, serial: aid.voucher_serial, ...windowFields,
  })

  const mail = recoveryVoucherUpdateEmail({ motherName, days, recoveryHome: aid.recovery_home, recoveryUntil })
  const res = await deliverMail(ben.email, mail.subject, mail.html, attachments, mailFor('maternity'))
  if (!res.ok) {
    console.error('[recovery-voucher] mail failed:', res.error)
    return { sent: false, reason: 'mail-failed' }
  }
  await notifyVouchersByPhone(admin, aidId, ['recovery'], ben.email)
  return { sent: true }
}
