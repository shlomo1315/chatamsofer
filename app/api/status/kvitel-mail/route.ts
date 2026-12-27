import { NextResponse } from 'next/server'
import { getServiceClient, serverMisconfigured, unauthorized } from '@/lib/apiAuth'
import { clientIp, rateLimit } from '@/lib/rateLimit'
import { verifyStatusKey } from '@/lib/statusKey'
import { runKvitelResendAudit } from '@/lib/kvitelResendAuditRun'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

// דוח קליטת מיילי הקוויטלך לבדיקה מרחוק, בלי סשן ובלי AWS. קריאה בלבד.
//   GET /api/status/kvitel-mail?since=YYYY-MM-DD   (ברירת מחדל: 7 ימים אחורה, עד 60)
//   כותרת: X-Status-Key (נוצר בלשונית המייל של הקוויטלך, מנהל בלבד)
// ⚠️ מספרים בלבד: אסור להחזיר מכאן שמות, כתובות, נושאים, מזהי מייל או טקסט שגיאה של ספק.

const DAY = 86_400_000

export async function GET(request: Request) {
  if (!rateLimit(`status-kvitel:${clientIp(request)}`, 10, 60_000)) {
    return NextResponse.json({ error: 'יותר מדי בקשות' }, { status: 429, headers: { 'Retry-After': '60' } })
  }
  const db = getServiceClient()
  if (!db) return serverMisconfigured()
  if (!await verifyStatusKey(db, request)) return unauthorized('מפתח לא תקין')

  const now = Date.now()
  const raw = new URL(request.url).searchParams.get('since')
  const parsed = raw && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? Date.parse(`${raw}T00:00:00Z`) : raw ? NaN : now - 7 * DAY
  if (Number.isNaN(parsed)) return NextResponse.json({ error: 'since חייב להיות YYYY-MM-DD' }, { status: 400 })
  const since = new Date(Math.max(parsed, now - 60 * DAY))

  const key = process.env.RESEND_API_KEY
  if (!key) return serverMisconfigured()
  const run = await runKvitelResendAudit(db, key, since)
  if ('error' in run) {
    console.error('[status/kvitel-mail]', run.error)
    return NextResponse.json({ error: 'הבדיקה נכשלה' }, { status: 502 })
  }
  const { summary: s } = run
  return NextResponse.json({
    since: since.toISOString(),
    received: s.total, ingested: s.ok, missing: s.missing,
    notStored: s.byReason['not-stored'], storedNoRequest: s.byReason['stored-no-request'], duplicates: run.duplicates,
    requestsByStatus: run.requestsByStatus, manualReview: run.manualReview,
    viaLegacyMailbox: run.viaLegacyMailbox, withEmlAttachment: run.withEmlAttachment,
    // מעל 0: חלק מהמיילים לא נבדקו עד הסוף, והמספרים עלולים להיות חלקיים
    uncheckedMails: run.fullFetchFailed,
  }, { headers: { 'Cache-Control': 'no-store' } })
}
