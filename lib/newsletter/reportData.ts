import type { SupabaseClient } from '@supabase/supabase-js'
import { buildCampaignReport, type CampaignReport, type ReportEvent, type ReportRecipient } from './report'

// טעינת כל הנתונים של קמפיין לדוח: כל הנמענים (בעמודים, בלי תקרה),
// האירועים של הנמענים האלה בלבד, וההסרות שנעשו מהקמפיין.

const PAGE = 1000
const ID_CHUNK = 150 // רשימת מזהים ב-in() נכנסת לכתובת הבקשה, לכן במנות

async function all<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE) {
    // נפילה רגעית של שער בסיס הנתונים (502) מחזירה שגיאה: מנסים שוב לפני שמוותרים
    let res = await fetchPage(from, from + PAGE - 1)
    for (let retry = 0; res.error && retry < 2; retry++) {
      await new Promise(r => setTimeout(r, 700))
      res = await fetchPage(from, from + PAGE - 1)
    }
    const { data, error } = res
    if (error) throw new Error(error.message)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

const EVENT_COLUMNS = 'recipient_id, event_type, link_url, user_agent, created_at, device, client, os, is_machine, raw_machine:raw->machine, raw_device:raw->>device, raw_client:raw->>client, raw_os:raw->>os'

type SlimEvent = Omit<ReportEvent, 'raw'> & {
  raw_machine: unknown; raw_device: string | null; raw_client: string | null; raw_os: string | null
}

export function toReportEvent(e: SlimEvent): ReportEvent {
  const { raw_machine, raw_device, raw_client, raw_os, ...rest } = e
  return { ...rest, raw: { machine: raw_machine, device: raw_device, client: raw_client, os: raw_os } }
}

export interface CampaignHead {
  id: string; name: string; subject: string | null; status: string
  total_count: number | null; started_at: string | null; completed_at: string | null
}

export async function loadCampaignReport(db: SupabaseClient, id: string, now = new Date()): Promise<{ campaign: CampaignHead; report: CampaignReport } | null> {
  const { data: campaign } = await db.from('campaigns')
    .select('id, name, subject, status, total_count, started_at, completed_at').eq('id', id).maybeSingle()
  if (!campaign) return null

  const recipients = await all<ReportRecipient>((from, to) => db.from('campaign_recipients')
    .select('id, email, status, sent_at, delivered_at, opened_at, open_count, clicked_at, click_count, bounced_at, complained_at, error, merge_data')
    .eq('campaign_id', id).order('id').range(from, to))

  const ids = recipients.filter(r => r.opened_at || r.clicked_at || r.status === 'sent').map(r => r.id)
  const events: ReportEvent[] = []
  for (let i = 0; i < ids.length; i += ID_CHUNK * 4) {
    const groups = [0, 1, 2, 3].map(k => ids.slice(i + k * ID_CHUNK, i + (k + 1) * ID_CHUNK)).filter(g => g.length)
    // רק העמודות שהדוח צריך. את raw (כל המטען של ה-webhook) לא מורידים, אלא מוציאים ממנו 4 שדות
    const parts = await Promise.all(groups.map(g => all<SlimEvent>((from, to) => db.from('email_events')
      .select(EVENT_COLUMNS).in('recipient_id', g).in('event_type', ['opened', 'clicked']).order('created_at').range(from, to))))
    for (const p of parts) for (const e of p) events.push(toReportEvent(e))
  }

  const unsubs = await all<{ email: string }>((from, to) => db.from('unsubscribes')
    .select('email').eq('campaign_id', id).range(from, to))

  return {
    campaign: campaign as CampaignHead,
    report: buildCampaignReport(recipients, events, new Set(unsubs.map(u => u.email.toLowerCase())), now),
  }
}
