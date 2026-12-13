import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/apiAuth'
import { setAidPortalPassword, hasAidPortalPassword } from '@/lib/aidPortalAuth'
import { revokeAllSessions } from '@/lib/portalSessions'

export const dynamic = 'force-dynamic'

// GET — האם הוגדרה סיסמה לקישור הצפייה בבקשות הסיוע
export async function GET() {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'נדרשות הרשאות מנהל' }, { status: 403 })
  return NextResponse.json({ hasPassword: await hasAidPortalPassword() })
}

// POST — קביעת/החלפת הסיסמה. החלפה מנתקת את כל מי שנכנס עם הסיסמה הקודמת.
export async function POST(req: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'נדרשות הרשאות מנהל' }, { status: 403 })
  const { password } = await req.json().catch(() => ({}))
  if (!password || String(password).length < 8) {
    return NextResponse.json({ error: 'הסיסמה חייבת להכיל לפחות 8 תווים' }, { status: 400 })
  }
  await setAidPortalPassword(String(password))
  const revoked = await revokeAllSessions('aid', 'password-change')
  return NextResponse.json({ ok: true, revoked })
}
