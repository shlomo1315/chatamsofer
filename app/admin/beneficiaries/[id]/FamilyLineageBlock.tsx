import LineageCardView from './LineageCardView'
import FamilyLineageEditButton from './FamilyLineageEditButton'
import type { ChainGen } from './LineageChainChips'
import { MIN_GENERATIONS } from '@/lib/minGenerations'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (שלמה: "אחידות בכל המערכת של סדר הדורות") — בלוק סדר הדורות של
// משפחה בכל כרטסת בניהול (צאצא, יולדת): אותו רכיב, אותה הדגשת נרשם
// ("הנרשם · הכרטסת הזאת"), אותה אזהרת דורות חסרים. בלי "תיקון סדר הדורות",
// "שנה שיוך לעץ" ו"הצג עץ שושלת מלא" — הוסרו לבקשת שלמה.
// 🔴 17.12 (שלמה): "עריכת סדר הדורות" חזר — למזכירות עם הרשאה (FamilyLineageEditButton).
// ─────────────────────────────────────────────────────────────────────────────
export default function FamilyLineageBlock({ beneficiaryId, nodeId, gens, selfIsNode, eligibilityStatus, allowMaternityEdit }: {
  beneficiaryId: string
  nodeId: string | null
  gens: ChainGen[]
  selfIsNode: boolean
  eligibilityStatus: string | null | undefined
  /** בכרטיס היולדת — גם עריכה ביולדות מתירה לערוך */
  allowMaternityEdit?: boolean
}) {
  const selfGen = gens.length ? Math.max(...gens.map(g => g.generation)) : 0
  const openStatus = !['approved', 'rejected'].includes(String(eligibilityStatus ?? ''))
  const shortChain = openStatus && selfGen > 0 && selfGen < MIN_GENERATIONS
  return (
    <div>
      {shortChain && (
        <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <p className="font-bold">סדר הדורות קצר: {selfGen} דורות, והמינימום הוא {MIN_GENERATIONS}.</p>
          <p className="mt-0.5">אין צאצא רשום בדור נמוך מ-{MIN_GENERATIONS}. יש להשלים את הדורות החסרים, או לדחות את התיק עם קישור לתיקון.</p>
        </div>
      )}
      <LineageCardView beneficiaryId={beneficiaryId} nodeId={nodeId} gens={gens} selfIsNode={selfIsNode} />
      <FamilyLineageEditButton beneficiaryId={beneficiaryId} gens={gens} allowMaternity={allowMaternityEdit} />
    </div>
  )
}
