import { describe, it, expect, vi, beforeEach } from 'vitest'

// מעקב פקס השובר: זמן היציאה לספק, תקציר לטבלת הנרשמים, והבדיקה האוטומטית מול MyFax.
const m = vi.hoisted(() => {
  const store = new Map<string, string>()
  const toRe = (p: string) => new RegExp(`^${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*')}$`, 's')
  type Row = { key: string; value: string }
  const col = (r: Row, c: string) => r[c as keyof Row]
  const query = (filters: ((r: Row) => boolean)[]) => {
    const rows = () => [...store.entries()].map(([key, value]) => ({ key, value })).filter(r => filters.every(f => f(r)))
    return {
      like: (c: string, p: string) => query([...filters, r => toRe(p).test(col(r, c))]),
      eq: (c: string, v: string) => query([...filters, r => col(r, c) === v]),
      maybeSingle: async () => ({ data: rows()[0] ?? null }),
      then: (ok: (r: { data: { key: string; value: string }[]; error: null }) => unknown) => ok({ data: rows(), error: null }),
    }
  }
  const db = {
    store,
    from: () => ({
      upsert: async (row: { key: string; value: string }) => { store.set(row.key, row.value); return { error: null } },
      select: () => query([]),
    }),
  }
  return { db, status: vi.fn() }
})
vi.mock('@/lib/fax/myfax', () => ({ myfaxStatus: m.status }))

import {
  saveFaxRequest, getFaxRequest, markFaxRequestSending, markFaxRequestSent, markFaxRequestFailed,
  faxSummary, attachFaxStatus, type FaxRequest,
} from '@/lib/holidayFaxRequests'
import { checkFaxDeliveries, checkAllFaxDeliveries, distributionsWithFaxInFlight } from '@/lib/holidayFaxDelivery'

const db = m.db as never
const seed = (distId: string, benId: string, faxCode?: string) => saveFaxRequest(db, {
  distributionId: distId, beneficiaryId: benId, recipientId: 'r', familyName: 'כהן', idLast3: '123',
  fax: '036123456', center: 'ירושלים', reason: 'phone_sent',
}, faxCode)

beforeEach(() => { m.db.store.clear(); m.status.mockReset() })

describe('זמן היציאה לספק (dispatchedAt)', () => {
  it('נשמר עם קוד מעקב מהשלוחה; בלי קוד — ריק', async () => {
    await seed('d1', 'a', 'F1'); await seed('d1', 'b')
    expect((await getFaxRequest(db, 'd1', 'a'))?.dispatchedAt).toBeTruthy()
    expect((await getFaxRequest(db, 'd1', 'b'))?.dispatchedAt).toBeNull()
  })

  it('בשליחה → נקבע; נמסר → sentAt נוסף וזמן היציאה נשמר', async () => {
    await seed('d1', 'a')
    await markFaxRequestSending(db, 'd1', 'a', 'F9')
    const sending = await getFaxRequest(db, 'd1', 'a')
    expect(sending).toMatchObject({ status: 'sending', faxCode: 'F9' })
    expect(sending?.dispatchedAt).toBeTruthy()
    await markFaxRequestSent(db, 'd1', 'a')
    const sent = await getFaxRequest(db, 'd1', 'a')
    expect(sent?.status).toBe('sent')
    expect(sent?.sentAt).toBeTruthy()
    expect(sent?.dispatchedAt).toBe(sending?.dispatchedAt)
  })

  it('סימון נשלח בלי יציאה קודמת (בקשה ישנה) → זמן היציאה = זמן הסימון', async () => {
    await seed('d1', 'a')
    await markFaxRequestSent(db, 'd1', 'a')
    const r = await getFaxRequest(db, 'd1', 'a')
    expect(r?.dispatchedAt).toBe(r?.sentAt)
  })

  it('כשל → חוזר לממתין וזמן היציאה מתאפס', async () => {
    await seed('d1', 'a', 'F1')
    await markFaxRequestFailed(db, 'd1', 'a', 'תפוס', false)
    expect(await getFaxRequest(db, 'd1', 'a')).toMatchObject({ status: 'pending', dispatchedAt: null, lastError: 'תפוס' })
  })
})

describe('תקציר לטבלת הנרשמים', () => {
  const base: FaxRequest = {
    distributionId: 'd1', beneficiaryId: 'a', recipientId: 'r', familyName: 'כהן', idLast3: '1', fax: '03',
    center: 'x', requestedAt: '2026-12-06T10:00:00Z', status: 'pending', reason: 'phone_sent', sentAt: null,
  }
  it('נשלח → שעת המסירה; בשליחה → שעת היציאה; בקשה ישנה בלי dispatchedAt → נפילה-לאחור', () => {
    expect(faxSummary({ ...base, status: 'sent', sentAt: 'S', dispatchedAt: 'D' }).at).toBe('S')
    expect(faxSummary({ ...base, status: 'sending', dispatchedAt: 'D' }).at).toBe('D')
    expect(faxSummary({ ...base, status: 'sending', lastAttemptAt: 'L' }).at).toBe('L')
    expect(faxSummary({ ...base, status: 'sending' }).at).toBe(base.requestedAt)
  })
  it('שגיאה מוצגת רק בממתין', () => {
    expect(faxSummary({ ...base, lastError: 'תפוס' }).error).toBe('תפוס')
    expect(faxSummary({ ...base, status: 'sent', sentAt: 'S', lastError: 'ישן' }).error).toBeNull()
  })
  it('הצמדה לפי beneficiary_id, שורה בלי בקשה → null', async () => {
    await seed('d1', 'a', 'F1'); await seed('d2', 'b', 'F2')
    const rows = await attachFaxStatus(db, 'd1', [{ id: '1', beneficiary_id: 'a' }, { id: '2', beneficiary_id: 'b' }, { id: '3', beneficiary_id: null }])
    expect(rows.map(r => r.fax_status?.status ?? null)).toEqual(['sending', null, null])
    expect(rows[0].fax_status?.fax).toBe('036123456')
  })
})

describe('בדיקת מסירה אוטומטית', () => {
  it('מוצאת רק חלוקות עם פקס בשליחה', async () => {
    await seed('d1', 'a', 'F1'); await seed('d2', 'b'); await seed('d3', 'c', 'F3')
    await markFaxRequestSent(db, 'd3', 'c')
    expect(await distributionsWithFaxInFlight(db)).toEqual(['d1'])
  })

  it('נמסר → נשלח, כשל → ממתין עם סיבה, בתהליך/תקלת ספק → ממתין לבדיקה הבאה', async () => {
    await seed('d1', 'a', 'FA'); await seed('d1', 'b', 'FB'); await seed('d1', 'c', 'FC'); await seed('d1', 'd', 'FD')
    m.status.mockImplementation(async (code: string) => ({
      FA: { ok: true, result: { state: 'sent' } },
      FB: { ok: true, result: { state: 'failed', error: 'מספר פקס שגוי' } },
      FC: { ok: true, result: { state: 'in_progress' } },
      FD: { ok: false, error: 'רשת' },
    } as Record<string, unknown>)[code])
    expect(await checkFaxDeliveries(db, 'd1')).toEqual({ delivered: 1, failed: 1, waiting: 2 })
    expect((await getFaxRequest(db, 'd1', 'a'))?.status).toBe('sent')
    expect(await getFaxRequest(db, 'd1', 'b')).toMatchObject({ status: 'pending', lastError: 'מספר פקס שגוי', attempts: 1 })
    expect((await getFaxRequest(db, 'd1', 'c'))?.status).toBe('sending')
  })

  it('הסבב הכללי עובר על כל החלוקות; בלי פקס בשליחה — אין פנייה לספק', async () => {
    expect(await checkAllFaxDeliveries(db)).toEqual({ delivered: 0, failed: 0, waiting: 0 })
    expect(m.status).not.toHaveBeenCalled()
    await seed('d1', 'a', 'F1'); await seed('d2', 'b', 'F2')
    m.status.mockResolvedValue({ ok: true, result: { state: 'sent' } })
    expect(await checkAllFaxDeliveries(db)).toEqual({ delivered: 2, failed: 0, waiting: 0 })
    expect(await distributionsWithFaxInFlight(db)).toEqual([])
  })
})
