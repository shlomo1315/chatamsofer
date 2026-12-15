// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (שלמה: "שיראו מי הנרשם מודגש, אחידות בכל המערכת") — הנרשם עצמו
// בסוף סדר הדורות, מחושב במקום אחד לכרטסת הצאצא ולכרטסת היולדת.
//
// לכל נרשם יש בדרך כלל צומת משלו (ensureBeneficiaryNode), ואז השרשרת כבר
// מסתיימת בו. כשאין (צומת ישן שמצביע לאב) — הנרשם נוסף כדור אחרון, ממתין.
// הזיהוי מבני קודם: ת"ז הצומת מול ת"ז הכרטסת; השמות הם רשת גיבוי.
// ─────────────────────────────────────────────────────────────────────────────
import { nodeIsSelf, ancestorIsNotSelf, type BeneficiaryForNode } from './beneficiaryNode'
export { ancestorIsNotSelf }



type Gen = {
  generation: number
  name: string
  status?: 'verified' | 'pending' | 'rejected' | null
  relation?: 'son' | 'son_in_law' | null
  color?: 'green' | 'orange' | 'red'
}

const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')

export function withSelfGen<G extends Gen>(
  gens: G[],
  ben: BeneficiaryForNode,
  terminal: { name: string; id_number?: string | null; generation?: number | null } | null,
): { gens: G[]; selfIsNode: boolean } {
  const benDigits = digits(ben.id_number)
  const selfIsNode = !!terminal && !ancestorIsNotSelf(ben, terminal) && (
    (!!benDigits && digits(terminal.id_number) === benDigits) || nodeIsSelf(ben, terminal.name)
  )
  if (selfIsNode) return { gens, selfIsNode }
  const lastGen = gens.length ? Math.max(...gens.map(g => g.generation)) : 1
  const fam = (ben.family_name ?? '').trim()
  const husband = (ben.full_name ?? '').trim()
  const wife = (ben.spouse_name ?? '').trim()
  const name = [fam, [husband, wife].filter(Boolean).join(' ו')].filter(Boolean).join(' ') || husband || 'הצאצא'
  // ⚠️ ממתין: הנרשם עצמו עוד לא אושר בעץ.
  const self = { generation: lastGen + 1, name, status: 'pending', relation: null, color: 'orange' } as G
  return { gens: [...gens, self], selfIsNode }
}
