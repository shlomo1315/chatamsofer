import { describe, it, expect, vi, beforeEach } from 'vitest'

// קישורים דמה בזיכרון — בלי נתונים חיים. השמירה עצמה נבדקת ב-lineageChainSave.test.
const invites: Record<string, Record<string, unknown>> = {}
const save = vi.fn(async () => ({ ok: true, applied: false, reason: 'דור 3 אינו תואם', status: 'pending' }))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      let token: unknown
      const q = {
        select: () => q,
        eq: (_c: string, v: unknown) => { token = v; return q },
        maybeSingle: async () => ({ data: invites[String(token)] ?? null }),
      }
      return q
    },
  }),
}))
vi.mock('@/lib/lineageChainSave', () => ({ saveChainFromLink: (...a: unknown[]) => save(...(a as [])) }))
vi.mock('@/lib/lineageChainSaveDeps', () => ({ lineageSaveDeps: {} }))
vi.mock('@/lib/earlyLineageGate', () => ({ loadApprovedRefStrict: async () => ({ ok: true, ref: { has: () => true } }) }))
vi.mock('@/lib/maternityInquiry', () => ({ markMaternityInquiryAnswered: async () => {} }))
vi.mock('@/lib/lineageInquiry', () => ({ markLineageInquiryReturned: async () => {} }))

import { POST } from '@/app/api/public/lineage-review/apply/route'
import { __resetRateLimits } from '@/lib/rateLimit'

const CHAIN = Array.from({ length: 8 }, (_, i) => ({ generation: i + 1, name: i === 0 ? 'מרן החתם סופר' : `רבי פלוני ${i}`, relation: i === 0 ? null : 'son' }))
const NETFREE_IP = '5.100.248.1'
const req = (token: string) => ({
  json: async () => ({ token, chain: CHAIN }),
  headers: new Headers({ 'x-forwarded-for': NETFREE_IP }),
}) as never

const invite = (token: string, expiresInDays: number) => {
  invites[token] = {
    token, root_node_id: 'r', recipient_name: 'משפחת בדיקה', beneficiary_id: `b-${token}`, mode: 'order',
    revoked_at: null, expires_at: new Date(Date.now() + expiresInDays * 86_400_000).toISOString(),
  }
}

beforeEach(() => {
  for (const k of Object.keys(invites)) delete invites[k]
  __resetRateLimits(); save.mockClear()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'
})

describe('שמירת תיקון מהקישור', () => {
  it('קישור תקף — התיקון נשמר ומוחזר הסטטוס החדש', async () => {
    invite('tok-valid-0000000001', 20)
    const res = await POST(req('tok-valid-0000000001'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, status: 'pending' })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('קישור שפג תוקפו — 403 ושום דבר לא נשמר', async () => {
    invite('tok-expired-00000001', -1)
    const res = await POST(req('tok-expired-00000001'))
    expect(res.status).toBe(403)
    expect(save).not.toHaveBeenCalled()
  })

  it('30 משפחות מאותה כתובת של נטפרי באותה שעה — אף אחת לא נחסמת', async () => {
    for (let i = 0; i < 30; i++) {
      const t = `tok-netfree-${String(i).padStart(8, '0')}`
      invite(t, 20)
      expect((await POST(req(t))).status).toBe(200)
    }
    expect(save).toHaveBeenCalledTimes(30)
  })

  it('אותו קישור שנשלח שוב ושוב — נחסם אחרי 20 בשעה', async () => {
    invite('tok-spam-00000000001', 20)
    for (let i = 0; i < 20; i++) expect((await POST(req('tok-spam-00000000001'))).status).toBe(200)
    expect((await POST(req('tok-spam-00000000001'))).status).toBe(429)
  })
})
