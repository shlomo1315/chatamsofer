import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { updateKvitelRequests } from './kvitelStatusUpdate'

// מסד דמה שמתנהג כמו השער באמזון: .in() עם יותר מ-100 מזהים בכתובת = 414.
const UUID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
function fakeDb(opts: { failCall?: number } = {}) {
  const status = new Map<string, string>()
  const inSizes: string[][] = []
  let calls = 0
  const db = {
    from: () => ({
      update: (patch: { status: string }) => {
        let ids: string[] = []
        const q = {
          in: (_: string, v: string[]) => { ids = v; inSizes.push(v); return q },
          eq: (col: string, val: string) => { if (col === 'status') ids = ids.filter(id => (status.get(id) ?? 'pending') === val); return q },
          select: async () => {
            const n = calls++
            if (inSizes[inSizes.length - 1].length > 100 || n === opts.failCall) {
              return { data: null, error: { message: '<html><title>414 Request-URI Too Large</title></html>' } }
            }
            ids.forEach(id => status.set(id, patch.status))
            return { data: ids.map(id => ({ id })), error: null }
          },
        }
        return q
      },
    }),
  }
  return { db: db as unknown as SupabaseClient, status, inSizes }
}

describe('updateKvitelRequests — סימון "נשלח לציון" בקבוצות', () => {
  const ids = Array.from({ length: 380 }, (_, i) => UUID(i + 1))

  it('380 בקשות (המנה של 10.12.2026) מסומנות כולן, בלי .in() של יותר מ-30 מזהים', async () => {
    const { db, status, inSizes } = fakeDb()
    const res = await updateKvitelRequests(db, ids, { status: 'done' }, { status: 'pending' })
    expect(res.error).toBeNull()
    expect(res.ids).toHaveLength(380)
    expect(Math.max(...inSizes.map(s => s.length))).toBeLessThanOrEqual(30)
    expect([...status.values()].every(s => s === 'done')).toBe(true)
  })

  it('קבוצה שנכשלה: מוחזרת השגיאה, והמזהים שכן עודכנו — כדי שאפשר להחזיר אותם', async () => {
    const { db, status } = fakeDb({ failCall: 2 })
    const res = await updateKvitelRequests(db, ids, { status: 'done' })
    expect(res.error).toContain('414')
    expect(res.ids).toHaveLength(380 - 30)
    expect(res.ids.every(id => status.get(id) === 'done')).toBe(true)
  })

  it('תנאי match מוחל על כל קבוצה: מה שכבר לא "לא נשלח" לא נתפס', async () => {
    const { db, status } = fakeDb()
    status.set(ids[0], 'cancelled')
    const res = await updateKvitelRequests(db, ids, { status: 'done' }, { status: 'pending' })
    expect(res.ids).toHaveLength(379)
    expect(status.get(ids[0])).toBe('cancelled')
  })
})
