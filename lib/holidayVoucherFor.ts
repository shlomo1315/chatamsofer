import { voucherFamilyName } from '@/lib/voucherFamilyName'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildHolidayVoucher, holidayDistributionLabel } from '@/lib/holidayVoucher'
import { loadHolidayVoucherTexts } from '@/lib/holidayVoucherTexts'

// ─────────────────────────────────────────────────────────────────────────────
// שובר חלוקת חגים לנמען יחיד — משותף לפקס (שלוחת החגים) ולמייל (תיבת החגים).
//
// 🔴 כמו השליחה מהניהול (app/api/admin/holiday-voucher/send): השובר דורש
// מוקד ולא כרטיס — השובר הוא מה שמביאים למוקד כדי *לקבל* את הכרטיס.
// ─────────────────────────────────────────────────────────────────────────────

interface CenterRel { city: string; name: string; address: string | null; hours: string | null; phone: string | null }
interface BenRel { family_name: string | null; full_name: string | null; spouse_name?: string | null; gender?: string | null; email: string | null; eligibility_status?: string | null; phone?: string | null; phone2?: string | null; spouse_phone?: string | null }

const one = <T,>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null)

export type VoucherForResult =
  | { ok: true; pdf: Uint8Array; recipientId: string; centerLabel: string; center: CenterRel; familyName: string; email: string }
  | { ok: false; reason: 'not_registered' | 'no_center' | 'rejected' }

export const centerLabelOf = (c: { city: string; name: string }) =>
  c.city === c.name ? c.city : `${c.city} · ${c.name}`

export async function holidayVoucherFor(
  db: SupabaseClient,
  distributionId: string,
  beneficiaryId: string,
  opts: { fax?: boolean; color?: boolean } = {},
): Promise<VoucherForResult> {
  const { data } = await db.from('distribution_recipients')
    .select('id, center:holiday_centers(city, name, address, hours, phone), beneficiary:beneficiaries(family_name, full_name, spouse_name, gender, email, eligibility_status, phone, phone2, spouse_phone)')
    .eq('distribution_id', distributionId)
    .eq('beneficiary_id', beneficiaryId)
    .maybeSingle()
  if (!data) return { ok: false, reason: 'not_registered' }
  const row = data as { id: string; center: CenterRel | CenterRel[] | null; beneficiary: BenRel | BenRel[] | null }
  const c = one(row.center)
  if (!c) return { ok: false, reason: 'no_center' }
  const b = one(row.beneficiary)
  // 🔴 02.12: "נדחה" בצאצאים לא מקבל שובר.
  if (b?.eligibility_status === 'rejected') return { ok: false, reason: 'rejected' }

  const { data: distRow } = await db.from('distributions')
    .select('name, year, amount_per_family').eq('id', distributionId).maybeSingle()
  const dist = distRow as { name?: string | null; year?: string | null; amount_per_family?: number | string | null } | null
  // ⚠️ numeric מגיע כמחרוזת מ-PostgREST.
  const amount = dist?.amount_per_family != null ? Number(dist.amount_per_family) : null

  const familyName = voucherFamilyName(b)
  const centerLabel = centerLabelOf(c)
  const pdf = await buildHolidayVoucher({
    familyName,
    centerLabel,
    centerAddress: c.address,
    centerHours: c.hours,
    // 06.12: טלפון המוקד הוסר מהשובר; טלפוני המשפחה (להפעלה) נוספו.
    centerPhone: null,
    phones: [...new Set([b?.phone, b?.phone2, b?.spouse_phone].map(x => String(x ?? '').trim()).filter(Boolean))],
    distributionName: holidayDistributionLabel(dist?.name, dist?.year),
    amount: Number.isFinite(amount) ? amount : null,
    texts: await loadHolidayVoucherTexts(db),
    fax: opts.fax,
  }, { color: opts.color })
  return { ok: true, pdf, recipientId: row.id, centerLabel, center: c, familyName, email: (b?.email ?? '').trim() }
}
