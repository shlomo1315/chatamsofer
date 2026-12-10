import { getServiceClient } from '@/lib/apiAuth'

// מעקב פתיחה של מייל הגיליון. ציבורי בכוונה; הטוקן הוא של שורת המשלוח.
//   /o/<טוקן>      פיקסל נסתר (גיליונות ישנים, או כשהלוגו כבוי בעיצוב)
//   /o/<טוקן>.png  הלוגו שבראש המייל: נרשם כפתיחה ומפנה לתמונת הלוגו
// תמיד מחזיר תמונה, גם כשהטוקן לא תקין, כדי לא לשבור את המייל (וגם בתצוגה המקדימה).
export const dynamic = 'force-dynamic'

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')
const NO_STORE = 'no-store, no-cache, must-revalidate, private'

export async function GET(_r: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const isLogo = /\.png$/i.test(token)
  const id = token.replace(/\.(gif|png)$/i, '')
  if (UUID_RE.test(id)) {
    const db = getServiceClient()
    if (db) {
      const { error } = await db.rpc('gilyonot_track', { p_token: id, p_kind: 'open' })
      if (error) console.error('[gilyonot] רישום פתיחה נכשל:', error.message)
    }
  }
  // הפניה ולא הגשה מכאן: הלוגו עצמו נשמר במטמון של הדפדפן ושל שרתי התמונות, וההפניה לא, כך שכל פתיחה מגיעה אלינו
  if (isLogo) return new Response(null, { status: 302, headers: { Location: `${SITE}/logo-heichal-email.png`, 'Cache-Control': NO_STORE } })
  return new Response(GIF, { headers: { 'Content-Type': 'image/gif', 'Cache-Control': NO_STORE } })
}
