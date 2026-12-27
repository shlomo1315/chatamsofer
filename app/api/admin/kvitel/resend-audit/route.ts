import { NextResponse } from 'next/server'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { runKvitelResendAudit } from '@/lib/kvitelResendAuditRun'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

// אודיט קריאה בלבד: כמה מיילים הגיעו ל-k@ לפי Resend, כמה נשמרו, כמה נקלטו כבקשה, ולמה החסרים חסרים.
// הקליטה עצמה נעשית בכפתור הסנכרון (POST /api/admin/kvitel/mail-decode {all:true}), אחרי אישור.
// ⚠️ ה-middleware אינו מכסה /api: ההרשאה נבדקת כאן.

export async function GET() {
  const staff = await requirePermission('kvitel', 'view')
  if (!staff) return forbidden()
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  const key = process.env.RESEND_API_KEY
  if (!key) return NextResponse.json({ error: 'חסר RESEND_API_KEY' }, { status: 500 })

  const run = await runKvitelResendAudit(db, key)
  if ('error' in run) return NextResponse.json(run, { status: 502 })
  const { summary, ...rest } = run
  return NextResponse.json({ ...rest, ...summary }, { headers: { 'Cache-Control': 'no-store' } })
}
