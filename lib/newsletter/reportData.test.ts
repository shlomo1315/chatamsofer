import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadCampaignReport } from './reportData'

// מסד מדומה: חלוקה של 6,000 נמענים, 2,500 מהם פתחו. סופר בקשות ובתים שירדו.
function fakeDb(opts: { failFirstEventPages?: number } = {}) {
  const N = 6000
  const recipients = Array.from({ length: N }, (_, i) => ({
    id: `r${i}`, email: `u${i}@x.com`, status: 'sent', sent_at: '2026-12-01T10:00:00Z', delivered_at: null,
    opened_at: i < 2500 ? '2026-12-01T11:00:00Z' : null, open_count: i < 2500 ? 1 : 0,
    clicked_at: null, click_count: 0, bounced_at: null, complained_at: null, error: null, merge_data: { name: `n${i}` },
  }))
  const events = recipients.slice(0, 2500).map(r => ({
    recipient_id: r.id, event_type: 'opened', link_url: null, user_agent: null, created_at: '2026-12-01T11:00:00Z',
    device: 'נייד', client: 'Gmail', os: 'iOS', is_machine: false,
    raw_machine: null, raw_device: null, raw_client: null, raw_os: null,
  }))
  const stats = { requests: 0, eventSelects: [] as string[], failures: opts.failFirstEventPages ?? 0 }

  const from = (table: string) => {
    let cols = ''
    let ids: string[] | null = null
    let range: [number, number] = [0, 999]
    const q = {
      select(c: string) { cols = c; return q },
      eq() { return q }, order() { return q },
      in(col: string, v: string[]) { if (col === 'recipient_id') ids = v; return q },
      range(a: number, b: number) { range = [a, b]; return q },
      maybeSingle: async () => ({ data: { id: 'c1', name: 'חנוכה', subject: 's', status: 'sent', total_count: N, started_at: null, completed_at: null }, error: null }),
      then(res: (v: unknown) => unknown) {
        stats.requests++
        if (table === 'email_events') {
          stats.eventSelects.push(cols)
          if (stats.failures > 0) { stats.failures--; return Promise.resolve({ data: null, error: { message: '502 Bad Gateway' } }).then(res) }
        }
        const rows = table === 'campaign_recipients' ? recipients
          : table === 'email_events' ? events.filter(e => ids!.includes(e.recipient_id)) : []
        return Promise.resolve({ data: rows.slice(range[0], range[1] + 1), error: null }).then(res)
      },
    }
    return q
  }
  return { db: { from } as unknown as SupabaseClient, stats }
}

describe('loadCampaignReport מול חלוקה של 6,000 נמענים', () => {
  it('לא מושך את raw ולא select(*), והדוח נכון', async () => {
    const { db, stats } = fakeDb()
    const r = await loadCampaignReport(db, 'c1')
    expect(r!.report.metrics.opened).toBe(2500)
    expect(stats.eventSelects.length).toBeGreaterThan(0)
    for (const s of stats.eventSelects) {
      expect(s).not.toContain('*')
      expect(s).not.toMatch(/(^|,\s*)raw(,|$)/)
    }
  })

  it('שורדת כשל רגעי בשליפת אירועים בלי להפיל את הדוח', async () => {
    const { db } = fakeDb({ failFirstEventPages: 2 })
    const r = await loadCampaignReport(db, 'c1')
    expect(r!.report.metrics.opened).toBe(2500)
  })
})
