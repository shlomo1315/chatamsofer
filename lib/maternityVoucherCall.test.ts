import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const call = vi.fn()
let configured = true
vi.mock('./phoneCall', () => ({
  phoneCallConfigured: () => configured,
  placeTtsCall: (...a: unknown[]) => call(...a),
}))
vi.mock('@/lib/apiAuth', () => ({ getServiceClient: () => null }))

import { nextCallTime, notifyVouchersByPhone, runQueuedVoucherCall, voucherCallText } from './maternityVoucherCall'

type Row = Record<string, unknown>
const AID = { status: 'active', birth_type: 'live', beneficiary: { phone: '050-0000001', spouse_phone: '050-0000002', phone2: null } }

function fakeDb(aid: Row | null, queue: Row | null = null) {
  const state = { queue }
  const from = (table: string) => {
    let patch: Row | null = null
    const q = {
      select: () => q,
      eq: () => q,
      update: (p: Row) => { patch = p; return q },
      upsert: async (r: Row) => { state.queue = { ...r }; return { error: null } },
      maybeSingle: async () => ({ data: table === 'maternity_aids' ? aid : state.queue, error: null }),
      then: (res: (v: unknown) => unknown) => {
        if (patch) state.queue = { ...state.queue, ...patch }
        return Promise.resolve({ error: null }).then(res)
      },
    }
    return q
  }
  return { db: { from } as unknown as SupabaseClient, state }
}

const DAY = new Date('2026-12-29T10:00:00Z')      // יום שלישי 12:00
const NIGHT = new Date('2026-12-29T21:00:00Z')    // יום שלישי 23:00
const run = (db: SupabaseClient, v: ('card' | 'recovery')[] = ['card'], now = DAY) => notifyVouchersByPhone(db, 'a1', v, 'x@example.com', now)

beforeEach(() => {
  configured = true
  call.mockReset()
  call.mockResolvedValue({ ok: true })
  delete process.env.MATERNITY_VOUCHER_CALL_DISABLED
})

describe('מועד השיחה', () => {
  const at = (iso: string) => nextCallTime(new Date(iso)).toISOString()
  it('ביום מיד; בלילה בבוקר', () => {
    expect(at('2026-12-29T10:00:00Z')).toBe('2026-12-29T10:00:00.000Z')
    expect(at('2026-12-29T21:00:00Z')).toBe('2026-12-30T07:00:00.000Z')
    expect(at('2026-12-29T01:30:00Z')).toBe('2026-12-29T07:00:00.000Z')
  })
  it('אחרי חצות עד 02:00 (עדיין אתמול ב-UTC) הבוקר הוא של היום בישראל', () => {
    expect(at('2026-12-28T22:30:00Z')).toBe('2026-12-29T07:00:00.000Z')
  })
  it('שישי אחר הצהריים, שבת ומוצאי שבת בלילה: יום ראשון בבוקר', () => {
    for (const t of ['2026-12-25T13:00:00Z', '2026-12-26T10:00:00Z', '2026-12-26T20:00:00Z']) {
      expect(at(t)).toBe('2026-12-27T07:00:00.000Z')
    }
  })
})

describe('שיחה אחרי שליחת שוברים', () => {
  it('הנוסח לפי מה שנשלח', () => {
    expect(voucherCallText('{vouchers} למייל', ['card', 'recovery'])).toBe('השוברים לבית ההחלמה ולכרטיס המזון נשלחו למייל')
    expect(voucherCallText('{vouchers} למייל', ['recovery'])).toBe('השובר לבית ההחלמה נשלח למייל')
  })

  it('ביום: שיחה אחת, ולא לשני המספרים', async () => {
    const { db, state } = fakeDb(AID)
    await run(db, ['card', 'recovery'])
    expect(call).toHaveBeenCalledTimes(1)
    expect(call.mock.calls[0][0]).toBe('0500000001')
    expect(call.mock.calls[0][1]).toContain('לבית ההחלמה ולכרטיס המזון')
    expect(state.queue?.status).toBe('sent')
  })

  it('המספר הראשון נכשל: מנסים את השני', async () => {
    call.mockResolvedValueOnce({ ok: false, error: 'x' })
    await run(fakeDb(AID).db)
    expect(call.mock.calls.map(c => c[0])).toEqual(['0500000001', '0500000002'])
  })

  it('🔴 בלילה לא מחייגים; ושובר נוסף מצטרף לאותה שיחה', async () => {
    const { db, state } = fakeDb(AID)
    await run(db, ['card'], NIGHT)
    await run(db, ['recovery'], NIGHT)
    expect(call).not.toHaveBeenCalled()
    expect(state.queue).toMatchObject({ status: 'pending', send_after: '2026-12-30T07:00:00.000Z', payload: { vouchers: ['recovery', 'card'] } })
  })

  it('שליחה חוזרת של אותו שובר באותו יום לא מחייגת שוב; שובר אחר כן', async () => {
    const { db } = fakeDb(AID)
    await run(db, ['card'])
    await run(db, ['card'], new Date(DAY.getTime() + 600_000))
    expect(call).toHaveBeenCalledTimes(1)
    await run(db, ['recovery'], new Date(DAY.getTime() + 600_000))
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('🔴 לידה שקטה או בקשה שאינה מאושרת: אין שיחה', async () => {
    for (const aid of [{ ...AID, birth_type: 'silent' }, { ...AID, status: 'cancelled' }]) {
      const { db, state } = fakeDb(aid)
      await run(db)
      expect(state.queue?.status).toBe('cancelled')
    }
    expect(call).not.toHaveBeenCalled()
  })

  it('כשל בחיוג חוזר לתור לניסיון נוסף', async () => {
    call.mockResolvedValue({ ok: false, error: 'busy' })
    const { db, state } = fakeDb(AID)
    await run(db)
    expect(state.queue).toMatchObject({ status: 'pending', attempts: 1, last_error: 'busy', send_after: '2026-12-29T11:00:00.000Z' })
  })

  it('כבוי או לא מוגדר: לא קורה כלום', async () => {
    const { db, state } = fakeDb(AID)
    configured = false
    await run(db)
    configured = true
    process.env.MATERNITY_VOUCHER_CALL_DISABLED = '1'
    await run(db)
    expect(call).not.toHaveBeenCalled()
    expect(state.queue).toBeNull()
  })

  it('תקלת מסד לא נזרקת החוצה', async () => {
    const db = { from: () => { throw new Error('db') } } as unknown as SupabaseClient
    await expect(run(db)).resolves.toBeUndefined()
  })

  it('התור מחוץ לשעות: נדחה בלי לחייג', async () => {
    const job = { entity_id: 'a1', payload: { vouchers: ['card'] } }
    expect(await runQueuedVoucherCall(fakeDb(AID).db, job, NIGHT)).toEqual({ outcome: 'deferred', until: new Date('2026-12-30T07:00:00Z') })
    expect(call).not.toHaveBeenCalled()
    expect(await runQueuedVoucherCall(fakeDb(AID).db, job, DAY)).toEqual({ outcome: 'sent' })
  })
})
