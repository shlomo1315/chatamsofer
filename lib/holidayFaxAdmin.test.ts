import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

// ניהול בקשות פקס: הרשאות, מתג שליחה/רישום, "שליחת פקס עכשיו", "סימון נשלח", PDF בגרסת פקס.
const m = vi.hoisted(() => {
  const store = new Map<string, string>()
  const db = {
    store,
    from: () => ({
      upsert: async (row: { key: string; value: string }) => { store.set(row.key, row.value); return { error: null } },
      select: () => ({
        eq: (_c: string, key: string) => ({ maybeSingle: async () => ({ data: store.has(key) ? { value: store.get(key) } : null }) }),
        like: async (_c: string, p: string) => ({
          data: [...store.entries()].filter(([k]) => k.startsWith(p.replace(/%$/, ''))).map(([, value]) => ({ value })),
        }),
      }),
    }),
  }
  return { db, staff: true as boolean, section: '', sendFax: vi.fn(), voucherFor: vi.fn() }
})
vi.mock('@/lib/apiAuth', () => ({
  unauthorized: () => new Response('no', { status: 401 }),
  getServiceClient: () => m.db,
  requirePermission: async (section: string) => { m.section = section; return m.staff ? { email: 'admin@test' } : null },
}))
vi.mock('@/lib/telephony/interaction', () => ({ sendFax: m.sendFax }))
vi.mock('@/lib/holidayVoucherFor', () => ({ holidayVoucherFor: m.voucherFor }))
const faxStatus = vi.hoisted(() => vi.fn())
vi.mock('@/lib/fax/myfax', async (orig) => ({ ...await orig<typeof import('@/lib/fax/myfax')>(), myfaxStatus: faxStatus }))

import { GET, POST } from '@/app/api/admin/holiday-fax/route'
import { saveFaxRequest, listFaxRequests } from '@/lib/holidayFaxRequests'

const get = (qs: string) => GET({ nextUrl: new URL(`http://x/api?${qs}`) } as unknown as NextRequest)
const post = (body: unknown) => POST({ json: async () => body } as unknown as NextRequest)
const seed = (benId = 'b1') => saveFaxRequest(m.db as never, {
  distributionId: 'd1', beneficiaryId: benId, recipientId: 'r1', familyName: 'כהן', idLast3: '123',
  fax: '036123456', center: 'ירושלים', reason: 'send_failed',
})

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.db.store.clear(); m.staff = true
  m.sendFax.mockReset().mockResolvedValue({ ok: true, data: {} })
  m.voucherFor.mockReset().mockResolvedValue({ ok: true, pdf: new Uint8Array([1, 2]), recipientId: 'r1' })
})

describe('ניהול בקשות פקס', () => {
  it('בקשות היולדות — הרשאת יולדות; חלוקות — הרשאת חלוקות', async () => {
    await get('distribution_id=maternity'); expect(m.section).toBe('maternity')
    await post({ distribution_id: 'maternity', action: 'x' }); expect(m.section).toBe('maternity')
    await get('distribution_id=d1'); expect(m.section).toBe('distributions')
    await post({ distribution_id: 'd1', action: 'x' }); expect(m.section).toBe('distributions')
  })

  it('בלי הרשאה → 401, בכל הפעולות', async () => {
    m.staff = false
    expect((await get('distribution_id=d1')).status).toBe(401)
    expect((await post({ distribution_id: 'd1', action: 'set_mode', mode: 'register' })).status).toBe(401)
    expect(m.sendFax).not.toHaveBeenCalled()
  })

  it('מתג: ברירת מחדל auto, אפשר לעבור ל-register, ערך לא תקין נדחה', async () => {
    expect(await (await get('distribution_id=d1')).json()).toMatchObject({ mode: 'auto', requests: [] })
    expect((await post({ distribution_id: 'd1', action: 'set_mode', mode: 'x' })).status).toBe(400)
    await post({ distribution_id: 'd1', action: 'set_mode', mode: 'register' })
    expect((await (await get('distribution_id=d1')).json()).mode).toBe('register')
  })

  it('רשימה: ממתינות קודם, ובלי ת"ז מלאה', async () => {
    await seed('b1'); await seed('b2')
    await post({ distribution_id: 'd1', action: 'mark_sent', beneficiary_id: 'b1' })
    const { requests } = await (await get('distribution_id=d1')).json()
    expect(requests.map((r: { beneficiaryId: string }) => r.beneficiaryId)).toEqual(['b2', 'b1'])
    expect(requests[1].status).toBe('sent')
    expect(requests[0].idLast3).toBe('123')
  })

  it('שליחת פקס עכשיו: מצליח → סומן נשלח', async () => {
    await seed()
    expect((await post({ distribution_id: 'd1', action: 'send_now', beneficiary_id: 'b1' })).status).toBe(200)
    expect(m.sendFax).toHaveBeenCalledWith(expect.objectContaining({ to: '036123456', pdfBase64: 'AQI=' }))
    expect(m.voucherFor).toHaveBeenCalledWith(m.db, 'd1', 'b1', { fax: true })
    expect((await listFaxRequests(m.db as never, 'd1'))[0].status).toBe('sent')
  })

  it('שליחת פקס עכשיו: כשל → 502 והבקשה נשארת ממתינה', async () => {
    await seed()
    m.sendFax.mockResolvedValueOnce({ ok: false, error: 'שגיאה', code: 'api_writes_disabled' })
    expect((await post({ distribution_id: 'd1', action: 'send_now', beneficiary_id: 'b1' })).status).toBe(502)
    expect((await listFaxRequests(m.db as never, 'd1'))[0].status).toBe('pending')
  })

  it('שליחה חוזרת אחרי שנשלח → 409 בלי פקס נוסף', async () => {
    await seed()
    await post({ distribution_id: 'd1', action: 'mark_sent', beneficiary_id: 'b1' })
    expect((await post({ distribution_id: 'd1', action: 'send_now', beneficiary_id: 'b1' })).status).toBe(409)
    expect(m.sendFax).not.toHaveBeenCalled()
  })

  it('בקשה שלא קיימת → 404 (אי אפשר להפיק שובר למשפחה אקראית)', async () => {
    expect((await post({ distribution_id: 'd1', action: 'send_now', beneficiary_id: 'zz' })).status).toBe(404)
    expect((await get('distribution_id=d1&beneficiary_id=zz&pdf=1')).status).toBe(404)
    expect(m.voucherFor).not.toHaveBeenCalled()
  })

  it('שליחת כל הממתינים: שולח רק ממתינים, עם קוד מעקב → "בשליחה"', async () => {
    await seed('b1'); await seed('b2'); await seed('b3')
    await post({ distribution_id: 'd1', action: 'mark_sent', beneficiary_id: 'b3' })
    m.sendFax.mockResolvedValue({ ok: true, data: { faxCode: 'F1' } })
    const d = await (await post({ distribution_id: 'd1', action: 'send_all' })).json()
    expect(d).toMatchObject({ sent: 2, failed: 0, remaining: 0 })
    expect(m.sendFax).toHaveBeenCalledTimes(2)
    const rows = await listFaxRequests(m.db as never, 'd1')
    expect(rows.filter(r => r.status === 'sending').map(r => r.faxCode)).toEqual(['F1', 'F1'])
    expect(rows.filter(r => r.status === 'sending').every(r => !!r.dispatchedAt)).toBe(true)
  })

  it('בדיקת מצב מסירה: נמסר → "נשלח" עם שעת מסירה', async () => {
    await seed('b1')
    m.sendFax.mockResolvedValue({ ok: true, data: { faxCode: 'F1' } })
    await post({ distribution_id: 'd1', action: 'send_now', beneficiary_id: 'b1' })
    faxStatus.mockResolvedValueOnce({ ok: true, result: { state: 'sent' } })
    expect(await (await post({ distribution_id: 'd1', action: 'check_status' })).json())
      .toMatchObject({ ok: true, delivered: 1, failed: 0, waiting: 0 })
    expect(faxStatus).toHaveBeenCalledWith('F1')
    const [r] = await listFaxRequests(m.db as never, 'd1')
    expect(r.status).toBe('sent')
    expect(r.sentAt).toBeTruthy()
    expect(r.dispatchedAt).toBeTruthy()
  })

  it('שליחת כל הממתינים: כשל נשאר ממתין עם סיבה, ולא נשלח שוב מיד', async () => {
    await seed('b1')
    m.sendFax.mockResolvedValue({ ok: false, error: 'MyFax: no credit' })
    expect(await (await post({ distribution_id: 'd1', action: 'send_all' })).json()).toMatchObject({ sent: 0, failed: 1 })
    const [r] = await listFaxRequests(m.db as never, 'd1')
    expect(r).toMatchObject({ status: 'pending', lastError: 'MyFax: no credit', attempts: 1 })
    // קריאה שנייה מיד אחריה — בתוך חלון ההמתנה, לא נשלח שוב (כך הלולאה במסך נעצרת)
    expect(await (await post({ distribution_id: 'd1', action: 'send_all' })).json()).toMatchObject({ sent: 0, failed: 0, remaining: 0 })
    expect(m.sendFax).toHaveBeenCalledTimes(1)
  })

  it('הורדת PDF בגרסת פקס לבקשה קיימת', async () => {
    await seed()
    const r = await get('distribution_id=d1&beneficiary_id=b1&pdf=1')
    expect(r.headers.get('Content-Type')).toBe('application/pdf')
    expect(m.voucherFor).toHaveBeenCalledWith(m.db, 'd1', 'b1', { fax: true })
  })
})
