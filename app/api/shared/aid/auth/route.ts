import { NextResponse } from 'next/server'
import { verifyAidPortalPassword, issueAidPortalToken, AID_PORTAL_COOKIE } from '@/lib/aidPortalAuth'
import { clientIp } from '@/lib/rateLimit'
import { guardedPasswordCheck } from '@/lib/portalLoginLock'

// כניסה לקישור הצפייה בבקשות הסיוע. נעילה לפי IP: 3 ניסיונות, ואז 3 שעות / 24 שעות.
export async function POST(req: Request) {
  try {
    const { password } = await req.json()
    if (!password) return NextResponse.json({ error: 'חסרה סיסמה' }, { status: 400 })
    const denied = await guardedPasswordCheck('aid-share-auth', clientIp(req), () => verifyAidPortalPassword(String(password)))
    if (denied) return NextResponse.json({ error: denied.error }, { status: denied.status })
    const token = await issueAidPortalToken({ userAgent: req.headers.get('user-agent'), ip: clientIp(req) })
    const res = NextResponse.json({ ok: true })
    res.cookies.set(AID_PORTAL_COOKIE, token, {
      httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 30 * 24 * 60 * 60,
    })
    return res
  } catch {
    return NextResponse.json({ error: 'שגיאה פנימית' }, { status: 500 })
  }
}
