import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { deadEmailsFrom, loadDeadEmails, trackGilyonDelivery, type BounceRow } from './gilyonotBounces'
import { fixSubscriberEmails } from './gilyonotSender'

// כתובות שחוזרות בגיליונות: הכלל (שני גיליונות / לצמיתות / ספאם) וה-webhook. מסד מדומה בזיכרון.

type Row = Record<string, unknown>

function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = []
    let op = 'select'
    let patch: Row = {}
    let lim = Infinity
    let range: [number, number] | null = null
    const rows = () => (tables[table] ??= []).filter(r => filters.every(f => f(r)))
    const run = () => {
      if (op === 'update') {
        const rs = rows()
        // אינדקס ייחודי על email, כמו ב-gilyonot_subscribers
        if (patch.email && tables[table].some(r => r.email === patch.email && !rs.includes(r))) return { data: null, error: { code: '23505', message: 'duplicate key' } }
        rs.forEach(r => Object.assign(r, patch))
        return { data: rs, error: null }
      }
      if (op === 'upsert') {
        if (!tables[table].some(r => r.email === patch.email)) tables[table].push({ ...patch })
        return { data: null, error: null }
      }
      const rs = rows()
      return { data: range ? rs.slice(range[0], range[1] + 1) : rs.slice(0, lim), error: null }
    }
    const q: Record<string, unknown> = {
      select: () => q, order: () => q,
      eq: (k: string, v: unknown) => { filters.push(r => r[k] === v); return q },
      neq: (k: string, v: unknown) => { filters.push(r => r[k] !== v); return q },
      not: (k: string) => { filters.push(r => r[k] != null); return q },
      or: () => { filters.push(r => r.bounced_at != null || r.complained_at != null); return q },
      limit: (n: number) => { lim = n; return q },
      range: (a: number, b: number) => { range = [a, b]; return q },
      update: (p: Row) => { op = 'update'; patch = p; return q },
      upsert: (p: Row) => { op = 'upsert'; patch = p; tables[table] ??= []; return q },
      maybeSingle: async () => { const r = run(); return { data: (r.data as Row[] | null)?.[0] ?? null, error: null } },
      then: (res: (v: unknown) => void) => res(run()),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}

const b = (email: string, issue: string, extra: Partial<BounceRow> = {}): BounceRow =>
  ({ email, issue_id: issue, bounce_type: 'Transient', bounced_at: '2026-12-01', complained_at: null, ...extra })

describe('deadEmailsFrom', () => {
  it('חזרה זמנית בשני גיליונות שונים = מתה', () => {
    expect([...deadEmailsFrom([b('a@gmil.com', 'i1'), b('A@gmil.com ', 'i2')])]).toEqual(['a@gmil.com'])
  })
  it('חזרה זמנית אחת, או פעמיים באותו גיליון, לא מספיקה', () => {
    expect(deadEmailsFrom([b('a@x.com', 'i1'), b('a@x.com', 'i1')]).size).toBe(0)
  })
  it('חזרה לצמיתות או ספאם פעם אחת = מתה', () => {
    const dead = deadEmailsFrom([
      b('p@x.com', 'i1', { bounce_type: 'Permanent' }),
      b('h@x.com', 'i1', { bounce_type: 'hard' }),
      b('s@x.com', 'i1', { bounced_at: null, bounce_type: null, complained_at: '2026-12-01' }),
    ])
    expect([...dead].sort()).toEqual(['h@x.com', 'p@x.com', 's@x.com'])
  })
})

describe('loadDeadEmails', () => {
  it('שולף בדפים מעבר ל-1000 שורות (תקרת Supabase)', async () => {
    const rows: Row[] = Array.from({ length: 2400 }, (_, i) => ({ id: i, ...b(`u${i % 1200}@x.com`, i < 1200 ? 'i1' : 'i2') }))
    const dead = await loadDeadEmails(fakeDb({ gilyonot_deliveries: rows }))
    expect(dead.size).toBe(1200)
  })
})

describe('fixSubscriberEmails — התיקון נשמר גם אצל המנוי', () => {
  it('מתקן מנוי, ומדלג כשהכתובת המתוקנת כבר שייכת למנוי אחר', async () => {
    const t = { gilyonot_subscribers: [
      { id: 's1', email: 'moshe@gmil.com' }, { id: 's2', email: 'dov@gmaij.com' }, { id: 's3', email: 'dov@gmail.com' },
    ] as Row[] }
    const n = await fixSubscriberEmails(fakeDb(t), [
      { from: 'moshe@gmil.com', to: 'moshe@gmail.com', subscriberId: 's1' },
      { from: 'dov@gmaij.com', to: 'dov@gmail.com', subscriberId: 's2' },
      { from: 'x@gmil.com', to: 'x@gmail.com', subscriberId: null },
    ])
    expect(n).toBe(1)
    expect(t.gilyonot_subscribers.map(r => r.email)).toEqual(['moshe@gmail.com', 'dov@gmaij.com', 'dov@gmail.com'])
  })
})

describe('trackGilyonDelivery', () => {
  it('כישלון אצל Resend אחרי הקבלה: המשלוח מסומן נכשל עם הסיבה, והנמען לא מוסר', async () => {
    const t = { gilyonot_deliveries: [delivery({ status: 'sent', subscriber_id: 's1' })], unsubscribes: [] as Row[], gilyonot_subscribers: [{ id: 's1', status: 'active' }] as Row[] }
    await trackGilyonDelivery(fakeDb(t), 'r2', 'email.failed', { failed: { reason: 'some_reason' } })
    expect(t.gilyonot_deliveries[0].status).toBe('failed')
    expect(t.gilyonot_deliveries[0].error).toContain('some_reason')
    expect(t.gilyonot_subscribers[0].status).toBe('active')
    expect(t.unsubscribes).toHaveLength(0)
  })
  const delivery = (over: Row = {}): Row => ({ id: 'd2', issue_id: 'i2', email: 'x@gmall.com', subscriber_id: null, resend_id: 'r2', bounced_at: null, ...over })
  const transient = { bounce: { type: 'Transient' } }

  it('חזרה זמנית ראשונה: נרשמת, לא מוסרת', async () => {
    const t = { gilyonot_deliveries: [delivery()], unsubscribes: [] as Row[], gilyonot_subscribers: [] as Row[] }
    await trackGilyonDelivery(fakeDb(t), 'r2', 'email.bounced', transient)
    expect(t.gilyonot_deliveries[0].bounced_at).toBeTruthy()
    expect(t.gilyonot_deliveries[0].bounce_type).toBe('Transient')
    expect(t.unsubscribes).toEqual([])
  })

  it('חזרה זמנית שנייה (גיליון אחר) של נמען מרשימה חיצונית: נרשם ברשימת ההסרות', async () => {
    const t = {
      gilyonot_deliveries: [delivery({ id: 'd1', issue_id: 'i1', resend_id: 'r1', bounced_at: '2026-12-03' }), delivery()],
      unsubscribes: [] as Row[], gilyonot_subscribers: [] as Row[],
    }
    await trackGilyonDelivery(fakeDb(t), 'r2', 'email.bounced', transient)
    expect(t.unsubscribes).toEqual([expect.objectContaining({ email: 'x@gmall.com', reason: 'bounce' })])
  })

  it('חזרה זמנית שנייה של מנוי: המנוי מסומן כמוסר', async () => {
    const t = {
      gilyonot_deliveries: [delivery({ id: 'd1', issue_id: 'i1', resend_id: 'r1', bounced_at: '2026-12-03', subscriber_id: 's1' }), delivery({ subscriber_id: 's1' })],
      unsubscribes: [] as Row[], gilyonot_subscribers: [{ id: 's1', email: 'x@gmall.com', status: 'active' }] as Row[],
    }
    await trackGilyonDelivery(fakeDb(t), 'r2', 'email.bounced', transient)
    expect(t.gilyonot_subscribers[0].status).toBe('unsubscribed')
    expect(t.unsubscribes).toEqual([])
  })

  it('חזרה לצמיתות: מוסרת כבר בפעם הראשונה, גם בלי מנוי', async () => {
    const t = { gilyonot_deliveries: [delivery()], unsubscribes: [] as Row[], gilyonot_subscribers: [] as Row[] }
    await trackGilyonDelivery(fakeDb(t), 'r2', 'email.bounced', { bounce: { type: 'Permanent' } })
    expect(t.unsubscribes).toEqual([expect.objectContaining({ email: 'x@gmall.com', reason: 'bounce' })])
  })

  it('מסירה רגילה לא מסירה אף אחד', async () => {
    const t = { gilyonot_deliveries: [delivery({ id: 'd1', issue_id: 'i1', resend_id: 'r1', bounced_at: '2026-12-03' }), delivery()], unsubscribes: [] as Row[], gilyonot_subscribers: [] as Row[] }
    await trackGilyonDelivery(fakeDb(t), 'r2', 'email.delivered', {})
    expect(t.gilyonot_deliveries[1].delivered_at).toBeTruthy()
    expect(t.unsubscribes).toEqual([])
  })
})
