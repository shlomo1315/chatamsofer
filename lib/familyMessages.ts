// איחוד כל מה שנשלח למשפחה לרשימה אחת, החדש ראשון: שיחות, מיילים, ומענים אוטומטיים.

export type MsgResult = 'sent' | 'delivered' | 'opened' | 'bounced' | 'failed' | 'scheduled'

export interface FamilyMessage {
  id: string
  channel: 'call' | 'email'
  at: string
  to: string
  title: string
  body: string | null
  result: MsgResult
  error: string | null
}

export interface OutRow { id: string; channel: string; address: string; kind: string; body: string | null; ok: boolean; error: string | null; source: string | null; created_at: string }
export interface SentRow { id: string; to_email: string; subject: string | null; resend_id: string | null; sent_at: string; scheduled_at?: string | null }
export interface EventRow { resend_id: string; event_type: string }
export interface AutoRow { id: string; to_email: string; subject: string | null; created_at: string }

const CALL_TITLE: Record<string, string> = {
  voice: 'שיחה עם הודעה מוקראת', recording: 'שיחה עם הודעה מוקלטת', ring: 'צינתוק', code: 'שיחה עם קוד אימות', call: 'שיחה',
}

/** מצב המייל לפי אירועי Resend. חזרה גוברת על הכול, אחריה פתיחה ואז מסירה. */
export function mailResult(events: Iterable<string>): MsgResult {
  const s = new Set(events)
  if (s.has('bounced')) return 'bounced'
  if (s.has('opened') || s.has('clicked')) return 'opened'
  if (s.has('delivered') || s.has('complained')) return 'delivered'
  return 'sent'
}

export function mergeMessages(
  src: { out: OutRow[]; sent: SentRow[]; events: EventRow[]; auto: AutoRow[] }, now = Date.now(),
): FamilyMessage[] {
  const ev = new Map<string, string[]>()
  for (const e of src.events) ev.set(e.resend_id, [...(ev.get(e.resend_id) ?? []), e.event_type])
  const all: FamilyMessage[] = [
    ...src.out.map((r): FamilyMessage => ({
      id: `o-${r.id}`, channel: r.channel === 'email' ? 'email' : 'call', at: r.created_at, to: r.address,
      title: r.channel === 'email' ? (r.body || 'מייל ללא נושא') : (CALL_TITLE[r.kind] ?? CALL_TITLE.call),
      body: r.channel === 'email' ? null : r.body,
      result: r.ok ? 'sent' : 'failed', error: r.error,
    })),
    ...src.sent.map((r): FamilyMessage => {
      const future = !!r.scheduled_at && new Date(r.scheduled_at).getTime() > now
      return {
        id: `s-${r.id}`, channel: 'email', at: r.scheduled_at || r.sent_at, to: r.to_email, title: r.subject || 'מייל ללא נושא', body: null,
        result: future ? 'scheduled' : mailResult(r.resend_id ? ev.get(r.resend_id) ?? [] : []), error: null,
      }
    }),
    ...src.auto.map((r): FamilyMessage => ({
      id: `a-${r.id}`, channel: 'email', at: r.created_at, to: r.to_email, title: r.subject || 'מענה אוטומטי', body: null, result: 'sent', error: null,
    })),
  ]
  return all.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
}
