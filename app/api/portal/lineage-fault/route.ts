// הדור שהבדיקה קבעה כשגוי בסדר הדורות של המשפחה המחוברת, לסימון באדום באזור האישי.
// אותו חישוב של "מה התקלה" בכרטסת (loadLineageFault); נשלח רק מספר הדור.
import { createClient } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { getPortalBeneficiaryId } from '@/lib/portalSession'
import { loadLineageFault } from '@/lib/lineageFaultLoad'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const beneficiaryId = getPortalBeneficiaryId(request)
  if (!beneficiaryId) return NextResponse.json({ error: 'נדרש אימות מחדש' }, { status: 401 })
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return NextResponse.json({ failedGeneration: null })
  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
  try {
    const r = await loadLineageFault(db, beneficiaryId)
    // כשל בחישוב = לא מסמנים כלום
    return NextResponse.json({ failedGeneration: r.ok ? r.explanation.failedGeneration : null }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ failedGeneration: null })
  }
}
