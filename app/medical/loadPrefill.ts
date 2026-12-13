import { cookies } from 'next/headers'
import { verifyPortalToken } from '@/lib/portalSession'
import { getAdminClient } from '@/lib/govData'
import type { Beneficiary } from '@/types'
import { kidsFromCard } from '@/lib/aidPrefillKids'
import { findAidYearBlock } from '@/lib/aidYearLimit'
import type { AidPrefill } from './AidWizard'

// צאצא שמחובר לאזור האישי מקבל את הפרטים מהכרטיס. בלי סשן: טופס מלא כמו בקישור.
export async function loadPrefill(): Promise<{ who: string; prefill: AidPrefill } | null> {
  const id = verifyPortalToken((await cookies()).get('pb_session')?.value)
  const admin = id ? getAdminClient() : null
  if (!id || !admin) return null
  const { data } = await admin.from('beneficiaries').select('*').eq('id', id).maybeSingle()
  const b = data as Beneficiary | null
  if (!b) return null
  const s = (v?: string | null) => v ?? ''
  const yearBlock = await findAidYearBlock(admin, s(b.id_number).replace(/\D/g, '') || s(b.id_number))
  return {
    who: `${s(b.full_name)} ${s(b.family_name)}`.trim(),
    prefill: {
      first: s(b.full_name), last: s(b.family_name), id: s(b.id_number), birth: s(b.birth_date).slice(0, 10),
      phone: s(b.phone), phone2: s(b.phone2), email: s(b.email), marital: s(b.marital_status),
      address: s(b.address), city: s(b.city),
      wife: { name: s(b.spouse_name), id: s(b.spouse_id_number), birth: s(b.spouse_birth_date).slice(0, 10), phone: s(b.spouse_phone) },
      kids: kidsFromCard(b.children),
      lineage: Array.isArray(b.lineage_chain)
        ? b.lineage_chain.map(c => ({ generation: c.generation, name: c.name, relation: c.relation }))
        : [],
      lineageManual: Array.isArray(b.lineage_manual) ? (b.lineage_manual as string[]) : null,
      // 🔴 אותו חישוב כמו fixSelfName בפורטל: נשוי ⇒ "שלמה ושרה ניימאן"
      lineageSelf: [
        s(b.marital_status).startsWith('נשו') && b.spouse_name ? `${s(b.full_name)} ו${b.spouse_name}`.trim() : s(b.full_name),
        s(b.family_name),
      ].filter(Boolean).join(' ').trim(),
      yearBlock,
    },
  }
}
