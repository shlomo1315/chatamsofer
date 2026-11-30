import type { Beneficiary } from '@/types'
import type { FamilyKid } from '@/lib/aidDepartmentV2'

// ילדים שכבר רשומים בכרטיס של הצאצא, בצורה שטופס הסיוע מציג. ילד שנוסף ועדיין ממתין לאישור לידה לא נכלל.
export function kidsFromCard(children: Beneficiary['children'] | null | undefined): FamilyKid[] {
  return (Array.isArray(children) ? children : [])
    .filter(c => c && (c.name ?? '').trim() && c.birth_status !== 'pending')
    .slice(0, 30)
    .map(c => ({
      name: c.name.trim(),
      id: (c.id_number ?? '').replace(/\D/g, '').slice(0, 9),
      birth: (c.birth_date ?? '').slice(0, 10),
      status: /נשוי|נשואה|married/i.test(c.marital_status ?? '') ? 'נשוי' : 'בבית',
    }))
}
