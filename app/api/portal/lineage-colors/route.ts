import { NextResponse, type NextRequest } from 'next/server'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { getServiceClient } from '@/lib/apiAuth'
import { lineageColorsByGen } from '@/lib/maternityLineage'
import { familyCanEditLineage, familyEditLockedMessage, isAutoRejection } from '@/lib/familyLineageEdit'
import { loadLineageFault } from '@/lib/lineageFaultLoad'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 — צבעי סדר הדורות של המשפחה המחוברת (האזור האישי וטפסי הבקשות).
// שלמה: "תצבע גם אצל המשפחות, חייב שיהיה אחיד לכולם". אותו חישוב כמו בניהול.
// מזוהה לפי חיבור הפורטל בלבד — כל משפחה רואה רק את שלה. מחזיר דור → צבע.
// ─────────────────────────────────────────────────────────────────────────────
export async function GET(request: NextRequest) {
  const benId = getPortalBeneficiaryId(request)
  if (!benId) return NextResponse.json({ colors: {} }, { status: 401 })
  const db = getServiceClient()
  if (!db) return NextResponse.json({ colors: {} }, { status: 500 })
  try {
    const [colors, { data: ben }, fault] = await Promise.all([
      lineageColorsByGen(db, benId),
      db.from('beneficiaries').select('eligibility_status, deep_review_reason, rejection_reason').eq('id', benId).maybeSingle(),
      // הדור שהבדיקה קבעה כשגוי — אותו חישוב כמו בקישור התיקון. כשל = בלי סימון.
      loadLineageFault(db, benId).catch(() => null),
    ])
    const failedGeneration = fault && fault.ok ? fault.explanation.failedGeneration : null
    // 🔴 15.12 — האם המשפחה רשאית לתקן (lib/familyLineageEdit). אותו כלל שהשרת אוכף בשמירה.
    const b = ben as { eligibility_status?: string | null; deep_review_reason?: string | null; rejection_reason?: string | null } | null
    const canEdit = familyCanEditLineage(b?.eligibility_status, b?.deep_review_reason, b?.rejection_reason)
    return NextResponse.json({
      colors, canEdit, failedGeneration,
      // 🔴 15.12 — נדחה אוטומטית: מסך התיקון באזור האישי (RejectedPortalScreen). רק דגל, בלי הסיבה הפנימית.
      autoRejected: isAutoRejection(b?.eligibility_status, b?.deep_review_reason, b?.rejection_reason), ...(canEdit ? {} : { lockedMessage: familyEditLockedMessage(b?.eligibility_status) }),
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ colors: {} })
  }
}
