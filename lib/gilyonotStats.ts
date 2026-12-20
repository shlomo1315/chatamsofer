// ─────────────────────────────────────────────────────────────────────────────
// פילוח שליחה של גיליון: מונים, ומצטבר לאורך זמן לגרף (לפי שעה, או לפי יום
// כשעברו יותר משלושה ימים). פונקציה טהורה, בלי מסד, כדי שאפשר לבדוק אותה.
// ─────────────────────────────────────────────────────────────────────────────

export interface DeliveryStatRow {
  status: 'pending' | 'sent' | 'failed'
  sent_at: string | null
  delivered_at: string | null
  opened_at: string | null
  downloaded_at: string | null
  bounced_at: string | null
  complained_at: string | null
  clicked_at?: string | null
  unsubscribed_at?: string | null
  /** כמה פעמים נטען הלוגו (פתיחות של אדם בלבד, כולל חזרות) */
  open_count?: number | null
}

export const STAT_KEYS = ['sent', 'delivered', 'opened', 'clicked', 'downloaded', 'unsubscribed', 'bounced', 'complained'] as const
export type StatKey = typeof STAT_KEYS[number]

export interface IssueStats {
  total: number
  pending: number
  failed: number
  counts: Record<StatKey, number>
  /** נשלחו ולא חזרו: הבסיס לאחוזים (מי שהמייל באמת יכול היה להגיע אליו) */
  reachable: number
  /** כל הפתיחות כולל חזרות של אותו נמען */
  totalOpens: number
  /** נקודות מצטברות: t = תחילת הדלי (ISO) */
  timeline: ({ t: string } & Record<StatKey, number>)[]
  bucket: 'hour' | 'day'
  /** פתיחות, הקלקות והורדות לפי שעה ביממה (שעון ישראל), 24 נקודות */
  byHour: { hour: number; opened: number; clicked: number; downloaded: number }[]
}

const hourFmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Jerusalem' })
const israelHour = (at: number) => Number(hourFmt.format(new Date(at)))

const HOUR = 3_600_000
const DAY = 24 * HOUR
const COL: Record<StatKey, keyof DeliveryStatRow> = {
  sent: 'sent_at', delivered: 'delivered_at', opened: 'opened_at',
  downloaded: 'downloaded_at', bounced: 'bounced_at', complained: 'complained_at',
  clicked: 'clicked_at', unsubscribed: 'unsubscribed_at',
}

export function buildIssueStats(rows: DeliveryStatRow[], now: Date = new Date()): IssueStats {
  const counts = Object.fromEntries(STAT_KEYS.map(k => [k, 0])) as Record<StatKey, number>
  let pending = 0, failed = 0, first = Infinity, totalOpens = 0, reachable = 0
  const times: { key: StatKey; at: number }[] = []
  for (const r of rows) {
    if (r.status === 'pending') pending++
    if (r.status === 'failed') failed++
    if (r.sent_at && !r.bounced_at) reachable++
    totalOpens += Math.max(0, Number(r.open_count) || 0)
    for (const key of STAT_KEYS) {
      const v = r[COL[key]]
      if (!v) continue
      const at = Date.parse(v as string)
      if (Number.isNaN(at)) continue
      counts[key]++
      times.push({ key, at })
      if (at < first) first = at
    }
  }

  if (!times.length) return { total: rows.length, pending, failed, counts, reachable, totalOpens, timeline: [], bucket: 'hour', byHour: Array.from({ length: 24 }, (_, hour) => ({ hour, opened: 0, clicked: 0, downloaded: 0 })) }

  const end = Math.max(now.getTime(), ...times.map(x => x.at))
  const bucket = end - first > 3 * DAY ? 'day' : 'hour'
  const size = bucket === 'day' ? DAY : HOUR
  const start = Math.floor(first / size) * size
  const n = Math.min(Math.floor((end - start) / size) + 1, bucket === 'day' ? 120 : 72)
  const perBucket = Array.from({ length: n }, () => Object.fromEntries(STAT_KEYS.map(k => [k, 0])) as Record<StatKey, number>)
  for (const { key, at } of times) perBucket[Math.min(Math.floor((at - start) / size), n - 1)][key]++

  const run = Object.fromEntries(STAT_KEYS.map(k => [k, 0])) as Record<StatKey, number>
  const timeline = perBucket.map((b, i) => {
    for (const k of STAT_KEYS) run[k] += b[k]
    return { t: new Date(start + i * size).toISOString(), ...run }
  })
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, opened: 0, clicked: 0, downloaded: 0 }))
  for (const { key, at } of times) if (key === 'opened' || key === 'clicked' || key === 'downloaded') byHour[israelHour(at)][key]++
  return { total: rows.length, pending, failed, counts, reachable, totalOpens, timeline, bucket, byHour }
}

// ─── פילוח האירועים (gilyonot_event_breakdown) ──────────────────────────────

export interface EventBreakdownRow {
  /** 'any' = שורת סיכום: כמה נמענים שונים "ביקר" אצלם סורק */
  kind: 'open' | 'click' | 'download' | 'any'
  client: string
  is_machine: boolean
  machine_reason: string | null
  events: number
  people: number
}

export interface EventSummary {
  /** יש יומן אירועים לגיליון (נשלח אחרי 20.12) */
  hasData: boolean
  /** פתיחות של אדם לפי תוכנת מייל (נמענים) */
  clients: { client: string; people: number }[]
  /** אפל טוענת את כל התמונות מראש, גם בלי שהמייל נפתח: לא נספר */
  appleOpens: number
  /** סורקי אבטחה: פתיחות והקלקות של מכונה (לפי User-Agent, הקלקה מהירה, כמה קישורים בבת אחת) */
  scannerPeople: number
  scannerClicks: number
}

const SCANNER = new Set(['scanner', 'fast', 'multi', 'scanner_pair'])

export function summarizeEvents(rows: EventBreakdownRow[]): EventSummary {
  const byClient = new Map<string, number>()
  let appleOpens = 0, scannerPeople = 0, scannerClicks = 0
  for (const r of rows) {
    const people = Number(r.people) || 0
    if (!r.is_machine) {
      if (r.kind === 'open') byClient.set(r.client, (byClient.get(r.client) ?? 0) + people)
      continue
    }
    if (r.kind === 'any') { if (r.machine_reason === 'scanner_any') scannerPeople = people; continue }
    if (r.machine_reason === 'apple') { if (r.kind === 'open') appleOpens += people }
    else if (SCANNER.has(r.machine_reason ?? '') && r.kind === 'click') scannerClicks += Number(r.events) || 0
  }
  const clients = [...byClient].map(([client, people]) => ({ client, people })).sort((a, b) => b.people - a.people)
  return { hasData: rows.some(r => r.kind !== 'any' || Number(r.events) > 0), clients, appleOpens, scannerPeople, scannerClicks }
}
