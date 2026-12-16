'use client'
import { useCan } from '@/components/StaffPermissions'
import LineageChainEditButton from '@/components/lineage/LineageChainEditButton'
import type { ChainGen } from './LineageChainChips'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 17.12.2026 (שלמה): "שהמזכירות תוכל לערוך סדר הדורות אצל משפחה מסוימת".
// חוזר לכרטסת (הוסר ב-15.12) — העורך המלא שנשמר דרך /api/admin/lineage/chain
// (saveChainByStaff: בדיקת הקובץ המאושר, סטטוס וסיבה מחושבים מחדש). מוצג למי
// שהנתיב מתיר: עריכה בעץ הדורות או בצאצאים, ובכרטיס היולדת גם עריכה ביולדות.
// בלי עריכה בעץ: שינוי קשר (בן/חתן) ושינוי שם של צומת קיים אינם נשמרים.
// ─────────────────────────────────────────────────────────────────────────────
export default function FamilyLineageEditButton({ beneficiaryId, gens, allowMaternity }: {
  beneficiaryId: string
  gens: ChainGen[]
  allowMaternity?: boolean
}) {
  const lineage = useCan('lineage', 'edit')
  const beneficiaries = useCan('beneficiaries', 'edit')
  const maternity = useCan('maternity', 'edit')
  if (!lineage && !beneficiaries && !(allowMaternity && maternity)) return null
  return <LineageChainEditButton beneficiaryId={beneficiaryId} initialChain={gens} label="עריכת סדר הדורות" />
}
