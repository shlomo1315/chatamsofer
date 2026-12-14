import { createServerClient } from '@supabase/ssr'
import { escapeLike } from '@/lib/likeEscape'
import { rateLimit, clientIp } from '@/lib/rateLimit'
import { NextResponse, type NextRequest } from 'next/server'
import {
  evaluateSession, authTimeFromAccessToken, readSeenCookie, makeSeenCookie, SEEN_COOKIE, SEEN_COOKIE_OPTIONS,
} from '@/lib/sessionPolicy'
import { maintenanceOn, isMaintenanceBlockedApi, MAINTENANCE_MESSAGE } from '@/lib/maintenance'

function noCache(res: NextResponse) {
  // Stop NetFree / browser from serving stale admin pages (incl. cached 404s).
  // ⚠️ no-cache ולא no-store — ראו ההסבר ב-next.config.ts. no-store ביטל את
  // ה-Router Cache של Next וגרם לכל ניווט פנימי לרנדר מחדש מהשרת.
  res.headers.set('Cache-Control', 'private, no-cache, must-revalidate, max-age=0')
  return res
}

// ─── מטמון פרופיל הצוות ──────────────────────────────────────────────────────
// ה-proxy רץ על *כל* בקשה ל-/admin, וכל ריצה עשתה 1-2 שאילתות profiles מעל
// getUser. זה מס קבוע לפני שהדף בכלל מתחיל לרנדר. הפרופיל (תפקיד/פעיל/
// mail_only) כמעט אינו משתנה, ולכן נשמר כאן ל-60 שניות לפי מזהה המשתמש.
// שינוי הרשאות נכנס לתוקף תוך דקה לכל היותר — וה-RLS וה-API חוסמים בכל מקרה.
type StaffProfile = { mail_only: boolean | null; role: string; is_active: boolean | null }
const PROFILE_TTL = 60_000
const profileCache = new Map<string, { at: number; prof: StaffProfile | null }>()

function cachedProfile(userId: string) {
  const hit = profileCache.get(userId)
  if (hit && Date.now() - hit.at < PROFILE_TTL) return hit.prof
  return undefined // undefined = אין במטמון · null = נבדק ואין פרופיל
}

function rememberProfile(userId: string, prof: StaffProfile | null) {
  // גיזום עצל — המפה לא תגדל בלי גבול בתהליך ארוך־חיים
  if (profileCache.size > 500) {
    for (const [k, v] of profileCache) if (Date.now() - v.at > PROFILE_TTL) profileCache.delete(k)
  }
  profileCache.set(userId, { at: Date.now(), prof })
}

// בידוד דומיין פורטל השדכנים: בדומיין הפורטל רק הפורטל וה-API שלו; בדומיין הראשי הפורטל לא קיים.
// פעיל רק כש-MATCHMAKER_HOST מוגדר (למשל mazal.example.co.il).
function matchmakerHostGate(request: NextRequest): NextResponse | null {
  const portalHost = (process.env.MATCHMAKER_HOST || '').trim().toLowerCase()
  if (!portalHost) return null
  const host = (request.headers.get('host') || '').split(':')[0].toLowerCase()
  const path = request.nextUrl.pathname
  const isPortalPath = path === '/matchmakers' || path.startsWith('/matchmakers/') || path.startsWith('/api/matchmakers/')
  if (host === portalHost) {
    if (path === '/') return NextResponse.redirect(new URL('/matchmakers', request.url))
    if (!isPortalPath && !path.startsWith('/_next/') && path !== '/favicon.ico') {
      return new NextResponse('לא נמצא', { status: 404 })
    }
    return null
  }
  return isPortalPath ? new NextResponse('לא נמצא', { status: 404 }) : null
}

// 🔴 14.12: קישור הרישום לכינוס הופץ בכתובת של CloudFront (d260sn85dgq6nx.cloudfront.net/kenes).
// נטפרי מעביר את הדף אבל חוסם כל שליחה (POST) לדומיין cloudfront.net ומחזיר 418, ולכן הנרשמים
// ראו "הבקשה נחסמה בדרך". מפנים את דף הכינוס לדומיין הראשי, שבו השליחה עוברת בנטפרי.
const MAIN_SITE = 'https://chasamsofer.co.il'
function kenesHostRedirect(request: NextRequest): NextResponse | null {
  const host = (request.headers.get('host') || '').split(':')[0].toLowerCase()
  const path = request.nextUrl.pathname
  if (!host.endsWith('.cloudfront.net')) return null
  if (path !== '/kenes' && !path.startsWith('/kenes/')) return null
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  return NextResponse.redirect(`${MAIN_SITE}${path}${request.nextUrl.search}`, 307)
}

export async function proxy(request: NextRequest) {
  const kenes = kenesHostRedirect(request)
  if (kenes) return kenes
  const gate = matchmakerHostGate(request)
  if (gate) return gate
  // מצב תחזוקה: כניסה, הרשמה ואימות מחזירים 503 גם מצד השרת (לא רק הסתרה בממשק)
  if (request.nextUrl.pathname.startsWith('/api/')) {
    if (maintenanceOn() && isMaintenanceBlockedApi(request.nextUrl.pathname)) {
      return NextResponse.json(
        { error: MAINTENANCE_MESSAGE, maintenance: true },
        { status: 503, headers: { 'Retry-After': '3600', 'Cache-Control': 'no-store' } },
      )
    }
    return NextResponse.next()
  }
  // ארכיון ציבורי: הגבלת קצב לפי IP, ואין בו שום לוגיקת ניהול או עוגיות
  if (request.nextUrl.pathname.startsWith('/archive/')) {
    const ok = rateLimit(`archive:${clientIp(request)}`, 120, 60_000)
    if (!ok) return new NextResponse('יותר מדי בקשות', { status: 429, headers: { 'Retry-After': '60' } })
    return NextResponse.next()
  }
  let response = NextResponse.next({ request })

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const isConfigured = supabaseUrl && supabaseUrl !== 'https://placeholder.supabase.co'

  const isAdminRoute = request.nextUrl.pathname.startsWith('/admin')
  const isLoginPage = request.nextUrl.pathname === '/login'

  if (!isConfigured) {
    // Dev mode: allow all routes, just protect against login loops
    return isAdminRoute ? noCache(response) : response
  }

  // מסלולים ציבוריים (פורטל, טופס רישום וכו') אינם דורשים אימות — מדלגים על קריאת
  // הרשת ל-getUser (חוסך ~0.3-0.5ש' לכל בקשה). האימות נדרש רק ב-/admin וב-/login.
  if (!isAdminRoute && !isLoginPage) return response

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // ⚠️ עטוף ב-try: אם רענון האסימון נכשל רגעית (למשל מרוץ סביב token rotation),
  // getUser עלול לזרוק. בלי הגנה כאן משתמש צוות מקבל ניתוק פתאומי ל-/login
  // דווקא בזמן שהסשן עדיין קיים בעוגיות.
  let user: { id: string; email?: string | null } | null = null
  try {
    const res = await supabase.auth.getUser()
    user = res.data.user ? { id: res.data.user.id, email: res.data.user.email } : null
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    console.error('[proxy] getUser נכשל:', msg)

    // נפילה-לאחור: אם יש session cookie תקין, נחלץ את המשתמש מ-getSession
    // במקום לנתק מיידית. זה מונע "התנתק כל כמה דקות" סביב גבול פקיעת הטוקן.
    try {
      const s = await supabase.auth.getSession()
      const su = s.data.session?.user
      if (su?.id) {
        user = { id: su.id, email: su.email ?? null }
        console.warn('[proxy] משתמש שוחזר מ-getSession אחרי כשל getUser')
      }
    } catch {
      // best-effort בלבד
    }
  }

  if (isAdminRoute && !user) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  if (user && isLoginPage) {
    return NextResponse.redirect(new URL('/admin/dashboard', request.url))
  }

  // משתמש מאומת אך ללא פרופיל צוות פעיל: /admin חסום עבורו גם ב-RLS וב-API,
  // אבל בלי הבדיקה כאן הוא עדיין מקבל את מסגרת הניהול (ריקה). נדחה כאן לפי
  // אותו קריטריון בדיוק כמו requireStaff (lib/apiAuth.ts): פרופיל קיים, פעיל,
  // ותפקיד מוכר — כולל נפילה-לאחור לפי אימייל לתמיכה בכניסת Google.
  if (isAdminRoute && user) {
    const path = request.nextUrl.pathname
    const isMailPath = path === '/admin/mail' || path.startsWith('/admin/mail/')

    let prof = cachedProfile(user.id) as StaffProfile | null | undefined
    if (prof === undefined) {
      const { data } = await supabase
        .from('profiles')
        .select('mail_only, role, is_active')
        .eq('id', user.id)
        .maybeSingle()
      prof = data

      if (!prof && user.email) {
        // ⚠️ נשאר ilike (התאמה חסרת רישיות — אימיילים נשמרים בטבלה כפי
        // שהוזנו). האינדקס profiles_email_lower_idx במיגרציה 20260809 הופך
        // אותו מסריקת טבלה מלאה לחיפוש אינדקס.
        const r = await supabase.from('profiles')
          .select('mail_only, role, is_active')
          .ilike('email', escapeLike(user.email)).maybeSingle()
        prof = r.data
      }
      rememberProfile(user.id, prof ?? null)
    }

    const STAFF_ROLES = ['admin', 'secretary', 'reviewer', 'collections']
    if (!prof || prof.is_active === false || !STAFF_ROLES.includes(prof.role)) {
      return NextResponse.redirect(new URL('/login', request.url))
    }

    // יוזרים "מייל בלבד": חסומים מכל המערכת חוץ מלשונית המייל.
    if (!isMailPath && prof.mail_only === true && prof.role !== 'admin') {
      return NextResponse.redirect(new URL('/admin/mail', request.url))
    }

    // מדיניות הסשן: תוקף מוחלט של 8 שעות מהכניסה, וניתוק על חוסר פעילות.
    // נאכפת כאן בשרת, כך שדפדפן שנשאר פתוח (או קוד שנעקף בו) לא משאיר סשן חי.
    let accessToken: string | undefined
    try { accessToken = (await supabase.auth.getSession()).data.session?.access_token } catch { /* best-effort */ }
    const now = Date.now()
    const verdict = evaluateSession({
      now,
      authAt: authTimeFromAccessToken(accessToken),
      seenAt: readSeenCookie(request.cookies.get(SEEN_COOKIE)?.value, user.id),
    })
    if (!verdict.ok) {
      // scope local: מבטל בשרת האימות רק את הסשן הזה, לא מחשבים אחרים של אותו משתמש
      try { await supabase.auth.signOut({ scope: 'local' }) } catch { /* העוגיות נמחקות בכל מקרה */ }
      const out = NextResponse.redirect(new URL(`/login?reason=${verdict.reason}`, request.url))
      response.cookies.getAll().forEach(c => out.cookies.set(c))
      for (const c of request.cookies.getAll()) {
        if (c.name.startsWith('sb-') || c.name.startsWith('ph_')) out.cookies.set(c.name, '', { path: '/', maxAge: 0 })
      }
      out.cookies.set(SEEN_COOKIE, '', { path: '/', maxAge: 0 })
      return noCache(out)
    }
    if (verdict.refreshSeen) {
      response.cookies.set(SEEN_COOKIE, makeSeenCookie(user.id, now), SEEN_COOKIE_OPTIONS)
    }
  }

  return isAdminRoute ? noCache(response) : response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|api|.*\\.svg$).*)',
    // נתיבי API של כניסה, הרשמה ואימות (למצב תחזוקה)
    '/api/portal/auth/:path*',
    '/api/portal/login',
    '/api/portal/public-register',
    '/api/portal/verify/:path*',
    '/api/portal/verify-email',
    '/api/portal/lookup',
    '/api/register',
    '/api/matchmakers/:path*',
  ],
}
