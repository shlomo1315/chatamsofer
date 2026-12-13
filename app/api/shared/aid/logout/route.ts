import { NextResponse, type NextRequest } from 'next/server'
import { AID_PORTAL_COOKIE, revokeAidPortalToken } from '@/lib/aidPortalAuth'

export async function POST(req: NextRequest) {
  await revokeAidPortalToken(req.cookies.get(AID_PORTAL_COOKIE)?.value)
  const res = NextResponse.json({ ok: true })
  res.cookies.set(AID_PORTAL_COOKIE, '', { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 0 })
  return res
}
