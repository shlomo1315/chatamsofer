import { describe, it, expect, vi } from 'vitest'
import { saveNamesOfApprovedPhone, savedNameRows } from './kvitelSavedNames'

describe('שמות שמורים מקוויטל שהוקלט בטלפון — נשמרים באישור (21.12)', () => {
  it('אותו אדם פעם אחת, ושורה בלי שם או בלי הורה לא נשמרת', () => {
    const rows = savedNameRows('R1', [
      { name: 'משה', relation: 'ben', parentName: 'שרה', requestType: 'refua' },
      { name: 'משה', relation: 'ben', parentName: 'שרה', requestType: 'parnasa' },
      { name: '', relation: 'ben', parentName: 'שרה', requestType: '' },
      { name: 'דוד', relation: 'ben', parentName: '', requestType: '' },
    ], 'T')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ requester_id: 'R1', name: 'משה', parent_name: 'שרה', last_used_at: 'T' })
  })

  it('רק בקשות טלפון שאושרו ויש להן פונה; השמות שלהן נשמרים לפונה', async () => {
    const upserts: unknown[] = []
    const filters: string[] = []
    const chain = (data: unknown[]) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'in', 'eq', 'order']) q[m] = (...a: unknown[]) => { filters.push(`${m}:${JSON.stringify(a)}`); return q }
      q.then = (res: (v: unknown) => unknown) => res({ data, error: null })
      return q
    }
    const db = {
      from: vi.fn((t: string) => {
        if (t === 'kvitel_requests') return chain([{ id: 'Q1', requester_id: 'R1' }, { id: 'Q2', requester_id: null }])
        if (t === 'kvitel_request_lines') return chain([{ request_id: 'Q1', name: 'משה', relation: 'ben', parent_name: 'שרה', request_type: 'refua', request_note: null }])
        return { upsert: async (rows: unknown) => { upserts.push(rows); return { error: null } } }
      }),
    }
    expect(await saveNamesOfApprovedPhone(db as never, ['Q1', 'Q2'])).toBe(1)
    expect(filters).toContain('eq:["channel","phone"]')
    expect(upserts).toHaveLength(1)
    expect((upserts[0] as { requester_id: string; name: string }[])[0]).toMatchObject({ requester_id: 'R1', name: 'משה' })
  })
})
