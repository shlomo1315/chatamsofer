import { NextResponse, type NextRequest } from 'next/server'
import { requireStaff } from '@/lib/apiAuth'
import { YiddishFailure, saveServiceConfig, serviceConfig } from '@/lib/telephony/yiddish'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'no-store' }

// חיבור לשירות היידיש. הסוד נשמר בהגדרה סודית ולא חוזר לעולם למסך.
export async function GET() {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403, headers: NO_STORE })
  const cfg = await serviceConfig()
  return NextResponse.json({ configured: !!cfg, from: cfg?.from ?? null, url: cfg?.url ?? null }, { headers: NO_STORE })
}

export async function POST(request: NextRequest) {
  if (!(await requireStaff(['admin']))) return NextResponse.json({ error: 'אין הרשאה' }, { status: 403 })
  let body: { url?: unknown; secret?: unknown }
  try { body = await request.json() } catch { return NextResponse.json({ error: 'בקשה לא תקינה' }, { status: 400 }) }
  try {
    await saveServiceConfig(String(body.url ?? ''), String(body.secret ?? ''))
    return NextResponse.json({ ok: true })
  } catch (e) {
    const f = e instanceof YiddishFailure ? e : new YiddishFailure('שגיאה', 500)
    return NextResponse.json({ error: f.message }, { status: f.status })
  }
}
