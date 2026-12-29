import type { SupabaseClient } from '@supabase/supabase-js'
import { PDFDocument } from 'pdf-lib'
import { cardWindowEnd, recoveryWindowEnd, recoveryDaysOf } from '@/lib/maternity'
import { canLinkMaternityCard } from '@/lib/maternityCardGate'
import { buildCardVoucherOnly, buildRecoveryVoucherOnly, voucherValidity, type VoucherInput } from '@/lib/maternityVoucher'
import { requestedVouchersEmail } from '@/lib/maternityStaticEmails'
import { deliverMail, type MailAttachment } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import type { VoucherKind } from '@/lib/maternityVoucherPrompt'

// ─────────────────────────────────────────────────────────────────────────────
// שוברי היולדת לפי דרישה (שלוחת היולדות): למייל הרשום או לפקס, בכל עת שהזכאות
// בתוקף — כמו בחלוקת החגים. משותף לשלוחה ולמסך בקשות הפקס של המשרד.
//
// 🔴 רק שובר שכבר מגיע לה — זהו העתק נוסף, לא זכאות חדשה:
//   כרטיס מזון — ביקשה, השובר הונפק, נוכה לה כרטיס מהמלאי, ועוד לא אספה אותו
//   (שובר נוסף אחרי האיסוף = אפשרות לקבל כרטיס שני במוקד).
//   הבראה — ביקשה, בתוך חלון הזכאות, ועוד לא הגיעה לבית ההחלמה.
// ─────────────────────────────────────────────────────────────────────────────

/** "מזהה החלוקה" של היולדות ברשימת בקשות הפקס (lib/holidayFaxRequests). */
export const MATERNITY_FAX_SCOPE = 'maternity'

interface Ben {
  email: string | null; full_name: string | null; family_name: string | null; spouse_name: string | null
  id_number: string | null; spouse_id_number: string | null; address: string | null; city: string | null
  phone: string | null; spouse_phone: string | null
}
export interface VoucherAid {
  id: string; status: string | null; birth_type: string | null; birth_date: string | null
  six_weeks_end: string | null; eligibility_extended: boolean | null; recovery_end_override: string | null
  recovery_home: string | null; recovery_arrived: boolean | null; is_twins: boolean | null
  recovery_eligibility_days: number | null; voucher_serial: string | null
  wants_food_card: boolean | null; wants_recovery: boolean | null
  card_voucher_status: string | null; card_status: string | null; card_load_status: string | null
  card_tlush_id: string | null; card_picked_up_at: string | null; card_center_id: string | null
}
const AID_COLS = 'id, status, birth_type, birth_date, six_weeks_end, eligibility_extended, recovery_end_override, recovery_home, recovery_arrived, is_twins, recovery_eligibility_days, voucher_serial, wants_food_card, wants_recovery, card_voucher_status, card_status, card_load_status, card_tlush_id, card_picked_up_at, card_center_id'
const BEN_COLS = 'email, full_name, family_name, spouse_name, id_number, spouse_id_number, address, city, phone, spouse_phone'

/** אילו שוברים אפשר לשלוח ללידה הזו עכשיו. */
export function availableVoucherKinds(aid: VoucherAid, now = new Date()): VoucherKind[] {
  if (aid.status !== 'active') return []
  const open = (end: Date | null) => !!end && end >= now
  const kinds: VoucherKind[] = []
  if (aid.wants_food_card !== false && aid.card_voucher_status === 'issued' && canLinkMaternityCard(aid)
    && !aid.card_picked_up_at && open(cardWindowEnd(aid))) kinds.push('card')
  if (aid.wants_recovery !== false && !aid.recovery_arrived && open(recoveryWindowEnd(aid))) kinds.push('recovery')
  return kinds
}

export interface VoucherSet {
  aid: VoucherAid; ben: Ben; kinds: VoucherKind[]; familyName: string; motherName: string
}

/** הלידה הפעילה של המשפחה והשוברים הזמינים לה; null = אין מה לשלוח. */
export async function loadVoucherSet(db: SupabaseClient, beneficiaryId: string): Promise<VoucherSet | null> {
  const [aids, bens] = await Promise.all([
    db.from('maternity_aids').select(AID_COLS).eq('beneficiary_id', beneficiaryId)
      .order('birth_date', { ascending: false }).limit(20),
    db.from('beneficiaries').select(BEN_COLS).eq('id', beneficiaryId).maybeSingle(),
  ])
  if (aids.error) throw new Error(aids.error.message)
  if (bens.error) throw new Error(bens.error.message)
  const ben = bens.data as Ben | null
  if (!ben) return null
  for (const aid of (aids.data ?? []) as unknown as VoucherAid[]) {
    const kinds = availableVoucherKinds(aid)
    if (!kinds.length) continue
    const motherName = [ben.family_name, ben.spouse_name || ben.full_name].filter(Boolean).join(' ') || (ben.full_name ?? '')
    return { aid, ben, kinds, motherName, familyName: ben.family_name || ben.full_name || '' }
  }
  return null
}

async function buildAttachments(db: SupabaseClient, set: VoucherSet, fax: boolean) {
  const { aid, ben, kinds, motherName } = set
  let centers: VoucherInput['centers'] = []
  if (kinds.includes('card')) {
    // כמו במייל האישור: המוקד שנבחר, ובבקשות ישנות בלי מוקד — כל המוקדים הפעילים.
    const q = db.from('card_centers').select('name, city, address, pickup_days, pickup_hours')
    const { data, error } = await (aid.card_center_id ? q.eq('id', aid.card_center_id) : q.eq('is_active', true).order('name'))
    if (error) throw new Error(error.message)
    centers = (data ?? []) as VoucherInput['centers']
  }
  const input: VoucherInput = {
    motherName, motherId: ben.spouse_id_number || ben.id_number,
    address: ben.address, city: ben.city, phone: ben.phone, spousePhone: ben.spouse_phone,
    birthDate: aid.birth_date, recoveryHome: aid.recovery_home, recoveryDays: recoveryDaysOf(aid),
    serial: aid.voucher_serial, centers, silent: aid.birth_type === 'silent',
    sixWeeksEnd: aid.six_weeks_end, eligibilityExtended: aid.eligibility_extended, recoveryEndOverride: aid.recovery_end_override,
    fax,
  }
  const attachments: MailAttachment[] = [
    ...(kinds.includes('card') ? await buildCardVoucherOnly(input) : []),
    ...(kinds.includes('recovery') ? await buildRecoveryVoucherOnly(input) : []),
  ]
  return { input, attachments }
}

/** כל השוברים הזמינים בקובץ PDF אחד בשחור-לבן, מוכן לפקס. */
export async function maternityFaxPdf(db: SupabaseClient, set: VoucherSet): Promise<Uint8Array> {
  const { attachments } = await buildAttachments(db, set, true)
  const out = await PDFDocument.create()
  for (const a of attachments) {
    const src = await PDFDocument.load(Buffer.from(a.contentB64, 'base64'))
    for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p)
  }
  return out.save()
}

/** השוברים הזמינים לכתובת המייל הרשומה של המשפחה. */
export async function emailMaternityVouchers(db: SupabaseClient, set: VoucherSet): Promise<'sent' | 'no_email' | 'failed'> {
  const to = set.ben.email?.trim()
  if (!to) return 'no_email'
  const { input, attachments } = await buildAttachments(db, set, false)
  const mail = requestedVouchersEmail({
    motherName: set.motherName, kinds: set.kinds, validity: voucherValidity(input), silent: !!input.silent,
  })
  const res = await deliverMail(to, mail.subject, mail.html, attachments, mailFor('maternity'))
  if (!res.ok) console.error(`[maternity-vouchers] mail failed aid=${set.aid.id}: ${res.error}`)
  return res.ok ? 'sent' : 'failed'
}
