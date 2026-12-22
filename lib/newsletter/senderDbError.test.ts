import { describe, it, expect, vi, beforeEach } from 'vitest'

// 🔴 22.12: שער המסד החזיר 502 באמצע שליחה. שליפה שנכשלה נראתה כמו "אין עוד נמענים",
// והקמפיין היה נסגר כ"נשלח" כשאלפים עוד ממתינים.

const state = vi.hoisted(() => ({
  lock: true as boolean | null, fetchError: false, pending: 3 as number, campaignUpdates: [] as Record<string, unknown>[], fetched: 0,
}))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: async (n: string) => ({ data: n === 'try_worker_lock' ? state.lock : true, error: null }),
    from: (table: string) => {
      let head = false
      const q: Record<string, unknown> = {
        select: (_c: string, o?: { head?: boolean }) => { head = !!o?.head; return q },
        eq: () => q, lte: () => q, in: () => q, order: () => q, limit: () => q,
        update: (p: Record<string, unknown>) => { if (table === 'campaigns') state.campaignUpdates.push(p); return q },
        maybeSingle: async () => ({ data: { status: 'sending' }, error: null }),
        then: (ok: (v: unknown) => void) => ok(run()),
      }
      const run = () => {
        if (table === 'campaigns') return { data: [{ id: 'c1', subject: 's', content: [], content_mode: 'html', raw_html: 'x', status: 'sending' }], error: null }
        if (table === 'campaign_recipients') {
          if (head) return { count: state.pending, error: null }
          state.fetched++
          return state.fetchError ? { data: null, error: { message: '502 Bad Gateway' } } : { data: [], error: null }
        }
        return { data: [], error: null }
      }
      return q
    },
  }),
}))
vi.mock('../jewishCalendar', () => ({ isBlockedForMail: () => true }))

import { runCampaignSender, resetCampaignSenderForTest } from './sender'

const closed = () => state.campaignUpdates.some(p => p.status === 'sent')

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'; process.env.RESEND_API_KEY = 'r'
  Object.assign(state, { lock: true, fetchError: false, pending: 3, campaignUpdates: [], fetched: 0 })
  resetCampaignSenderForTest()
})

describe('קמפיין לא נסגר לפני הזמן', () => {
  it('שליפה שנכשלה (502) לא סוגרת את הקמפיין', async () => {
    state.fetchError = true; state.pending = 0
    await runCampaignSender()
    expect(state.fetched).toBe(1)
    expect(closed()).toBe(false)
  })
  it('שליפה ריקה כשעוד יש ממתינים לא סוגרת', async () => {
    await runCampaignSender()
    expect(closed()).toBe(false)
  })
  it('אין ממתינים: נסגר', async () => {
    state.pending = 0
    await runCampaignSender()
    expect(closed()).toBe(true)
  })
  it('שגיאה בתפיסת הנעילה = לא שולחים', async () => {
    state.lock = null
    await runCampaignSender()
    expect(state.fetched).toBe(0)
  })
})
