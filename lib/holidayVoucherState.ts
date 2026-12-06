import { voucherFamilyName } from '@/lib/voucherFamilyName'
import type { SupabaseClient } from '@supabase/supabase-js'
import { holidayDistributionLabel } from '@/lib/holidayVoucher'
import { isVoucherReleased, isVoucherPrinted } from '@/lib/holidayVoucherRelease'
import { centerLabelOf } from '@/lib/holidayVoucherFor'

// ─────────────────────────────────────────────────────────────────────────────
// מצב השובר באזור האישי של משפחה אחת.
//
//   none      – המשפחה לא רשומה לחלוקה: לא מציגים כלום
//   no_center – רשומה אבל לא בחרה מוקד: "בחירת מוקד"
//   pending   – בחרה מוקד, אבל המנהל עוד לא שלח לכולם: "השובר יישלח למייל שלכם"
//   released  – נשלח לכולם: חלונית השובר (קופצת עד שהודפס)
//
// 🔴 המשפחה מזוהה לפי beneficiaryId מהסשן בלבד (מועבר מהנתיב), ולכן לא נחשף
// שובר של אחר. שם המשפחה, המוקד והשעות באים מהמערכת בלבד.
// ─────────────────────────────────────────────────────────────────────────────

export interface VoucherState {
  state: 'none' | 'no_center' | 'pending' | 'released'
  printed: boolean
  /** 06.12: כבר שויך והופעל כרטיס בחלוקה הזו (card_number + card_linked_at). */
  cardLinked: boolean
  /** 06.12: לכרטיס בדף ולחלון — הסכום ותוקף הכרטיס (dd.mm.yyyy). */
  amount: number | null
  expiry: string | null
  distributionName: string
  familyName: string
  email: string
  center: { label: string; address: string; hours: string } | null
}

interface CenterRel { city: string; name: string; address: string | null; hours: string | null }
interface BenRel { family_name: string | null; full_name: string | null; spouse_name?: string | null; gender?: string | null; email: string | null }

const one = <T,>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null)

const EMPTY: VoucherState = {
  state: 'none', printed: false, cardLinked: false, amount: null, expiry: null, distributionName: '', familyName: '', email: '', center: null,
}

export async function holidayVoucherState(
  db: SupabaseClient,
  distributionId: string,
  beneficiaryId: string,
): Promise<VoucherState> {
  const { data } = await db.from('distribution_recipients')
    .select('id, card_number, card_linked_at, center:holiday_centers(city, name, address, hours), beneficiary:beneficiaries(family_name, full_name, spouse_name, gender, email)')
    .eq('distribution_id', distributionId)
    .eq('beneficiary_id', beneficiaryId)
    .maybeSingle()
  if (!data) return EMPTY

  const row = data as { card_number?: string | null; card_linked_at?: string | null; center: CenterRel | CenterRel[] | null; beneficiary: BenRel | BenRel[] | null }
  const c = one(row.center)
  const b = one(row.beneficiary)

  const { data: distRow } = await db.from('distributions')
    .select('name, year, amount_per_family, card_expiry').eq('id', distributionId).maybeSingle()
  const dist = distRow as { name?: string | null; year?: string | null; amount_per_family?: number | string | null; card_expiry?: string | null } | null
  const amt = dist?.amount_per_family != null ? Number(dist.amount_per_family) : NaN
  const ex = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dist?.card_expiry ?? ''))

  const base = {
    distributionName: holidayDistributionLabel(dist?.name, dist?.year) ?? 'חלוקת חגים',
    familyName: voucherFamilyName(b),
    email: (b?.email ?? '').trim(),
    cardLinked: !!(row.card_number && row.card_linked_at),
    amount: Number.isFinite(amt) ? amt : null,
    expiry: ex ? `${ex[3]}.${ex[2]}.${ex[1]}` : null,
  }
  if (!c) return { ...EMPTY, ...base, state: 'no_center' }

  const center = { label: centerLabelOf(c), address: c.address ?? '', hours: c.hours ?? '' }
  const released = await isVoucherReleased(db, distributionId)
  if (!released) return { ...EMPTY, ...base, state: 'pending', center }

  const printed = await isVoucherPrinted(db, distributionId, beneficiaryId)
  return { ...base, state: 'released', printed, center }
}
