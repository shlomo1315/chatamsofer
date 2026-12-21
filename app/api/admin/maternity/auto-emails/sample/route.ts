import { NextResponse, type NextRequest } from 'next/server'
import { requirePermission, forbidden, getServiceClient } from '@/lib/apiAuth'
import { journeyEntry } from '@/lib/maternityEmailJourney'
import { renderEmailSampleById } from '@/lib/emailSamples'
import { ensureEmailTexts } from '@/lib/emailTextsStore'
import { getAutoReplyConfig } from '@/lib/autoReplyConfig'
import { renderAutoReply } from '@/lib/autoReplySender'

// ─────────────────────────────────────────────────────────────────────────────
// דוגמה של מייל מתוך לשונית "מיילים אוטומטיים" ביולדות.
// הדוגמה נבנית מאותה תבנית שנשלחת (lib/emailSamples.ts), עם נתוני דמה,
// ואחרי טעינת הנוסחים הערוכים — כך שהיא מראה את מה שיוצא היום.
// קריאה בלבד: לא נשלח שום מייל.
// ─────────────────────────────────────────────────────────────────────────────
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

export async function GET(request: NextRequest) {
  const staff = await requirePermission('maternity', 'view')
  if (!staff) return forbidden('אין הרשאה לצפות במיילי היולדות')

  const entry = journeyEntry(request.nextUrl.searchParams.get('key') ?? '')
  if (!entry) return NextResponse.json({ error: 'מייל לא מוכר' }, { status: 404 })

  await ensureEmailTexts()

  // המענה האוטומטי נערך במסך נפרד ונשמר בהגדרות התיבות — נבנה מההגדרה החיה.
  if (entry.key === 'auto_reply_maternity') {
    const db = getServiceClient()
    if (!db) return NextResponse.json({ error: 'שגיאת שרת' }, { status: 500 })
    const settings = (await getAutoReplyConfig(db)).maternity
    if (!settings) return NextResponse.json({ error: 'אין הגדרת מענה לתיבה' }, { status: 404 })
    const mail = renderAutoReply('maternity', settings)
    return NextResponse.json({ subject: mail.subject, html: mail.html, disabled: !settings.enabled })
  }

  const sample = renderEmailSampleById(entry.key)
  if (!sample) return NextResponse.json({ error: 'אין דוגמה למייל הזה' }, { status: 404 })
  return NextResponse.json(sample)
}
