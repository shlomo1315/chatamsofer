import { type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/apiAuth'

export const dynamic = 'force-dynamic'

// ─────────────────────────────────────────────────────────────────────────────
// פתיחת מייל השובר (06.12): תמונה שקופה 1×1 בתחתית המייל.
// ⚠️ ציבורי בכוונה (המייל נפתח אצל המשפחה, בלי התחברות). המזהה הוא UUID של
// שורת הנמען — לא ניתן לניחוש, ואינו חושף דבר: התגובה היא תמונה ריקה תמיד.
// ⚠️ חסימת תמונות אצל הנמען = לא נרשמת פתיחה. "לא נפתח" אינו הוכחה.
// ─────────────────────────────────────────────────────────────────────────────
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (UUID.test(id)) {
    const db = getServiceClient()
    if (db) {
      const { error } = await db.rpc('voucher_mail_track', { p_recipient: id, p_kind: 'open' })
      if (error) console.error('[track/voucher] open:', error.message)
    }
  }
  return new Response(GIF, {
    headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, no-cache, must-revalidate, private', Pragma: 'no-cache' },
  })
}
