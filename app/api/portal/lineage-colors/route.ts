import { NextResponse, type NextRequest } from 'next/server'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { getServiceClient } from '@/lib/apiAuth'
import { lineageColorsByGen } from '@/lib/maternityLineage'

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
    const colors = await lineageColorsByGen(db, benId)
    return NextResponse.json({ colors }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ colors: {} })
  }
}
