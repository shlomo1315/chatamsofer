import { NextResponse } from 'next/server'
import { Resend } from 'resend'
import { requirePermission, forbidden, getServiceClient, serverMisconfigured } from '@/lib/apiAuth'
import { auditKvitelMails, type AuditResendItem } from '@/lib/kvitelResendAudit'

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
  const resend = new Resend(key)

  const items: AuditResendItem[] = []
  let after: string | undefined
  for (let page = 0; page < 200; page++) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const opts: any = { limit: 100 }
    if (after) opts.after = after
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res: any = await (resend.emails as any).receiving.list(opts).catch((e: unknown) => ({ error: String(e) }))
    if (res?.error) return NextResponse.json({ error: `שליפה מ-Resend נכשלה: ${JSON.stringify(res.error)}`, fetched: items.length }, { status: 502 })
    const payload = res?.data ?? res
    const page_items: AuditResendItem[] = payload?.data ?? []
    items.push(...page_items)
    if (!payload?.has_more || !page_items.length) break
    after = page_items[page_items.length - 1]?.id
    if (!after) break
  }

  const ids = items.map(i => String(i.message_id ?? '')).filter(Boolean)
  const stored: { message_id: string | null; department: string | null; to_email: string | null }[] = []
  const refs: string[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const { data: a } = await db.from('inbound_emails').select('message_id, department, to_email').in('message_id', chunk)
    stored.push(...(a ?? []))
    const { data: b } = await db.from('kvitel_requests').select('source_ref').eq('channel', 'email').in('source_ref', chunk)
    refs.push(...(b ?? []).map((r: { source_ref: string }) => r.source_ref))
  }

  return NextResponse.json({ fetchedFromResend: items.length, ...auditKvitelMails(items, stored, refs) }, { headers: { 'Cache-Control': 'no-store' } })
}
