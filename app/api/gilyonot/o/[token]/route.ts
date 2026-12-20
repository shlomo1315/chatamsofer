import { getServiceClient } from '@/lib/apiAuth'
import { recordGilyonEvent } from '@/lib/gilyonotTrackEvent'

// מעקב פתיחה של מייל הגיליון. ציבורי בכוונה; הטוקן הוא של שורת המשלוח.
//   /o/<טוקן>      פיקסל נסתר (גיליונות ישנים, או כשהלוגו כבוי בעיצוב)
//   /o/<טוקן>.png  הלוגו שבראש המייל: נרשם כפתיחה ומפנה לתמונת הלוגו
// כל טעינה נרשמת ביומן עם תוכנת המייל. אפל (טעינה מראש) וסורקים נרשמים ולא נספרים: lib/gilyonotTrackEvent.ts
// תמיד מחזיר תמונה, גם כשהטוקן לא תקין, כדי לא לשבור את המייל (וגם בתצוגה המקדימה).
export const dynamic = 'force-dynamic'

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')
const NO_STORE = 'no-store, no-cache, must-revalidate, private'

function image(isLogo: boolean): Response {
  // הפניה ולא הגשה מכאן: הלוגו עצמו נשמר במטמון של הדפדפן ושל שרתי התמונות, וההפניה לא, כך שכל פתיחה מגיעה אלינו
  if (isLogo) return new Response(null, { status: 302, headers: { Location: `${SITE}/logo-heichal-email.png`, 'Cache-Control': NO_STORE } })
  return new Response(GIF, { headers: { 'Content-Type': 'image/gif', 'Cache-Control': NO_STORE } })
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const isLogo = /\.png$/i.test(token)
  const id = token.replace(/\.(gif|png)$/i, '')
  if (UUID_RE.test(id)) {
    const db = getServiceClient()
    if (db) {
      try {
        await recordGilyonEvent(db, { token: id, kind: 'open', ua: request.headers.get('user-agent'), method: request.method })
      } catch (e) { console.error('[gilyonot] רישום פתיחה נכשל:', e) }
    }
  }
  return image(isLogo)
}

// סורקים שולחים HEAD. מחזירים תמונה בלי לרשום.
export async function HEAD(_r: Request, { params }: { params: Promise<{ token: string }> }) {
  return image(/\.png$/i.test((await params).token))
}
