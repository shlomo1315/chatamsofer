import { describe, it, expect, vi, beforeEach } from 'vitest'

// מחיקה ועריכה של בקשת סיוע באדמין: הרשאה, אימות קלט, ורישום ביומן
const h = vi.hoisted(() => ({
  staff: { userId: 'u1' } as { userId: string } | null,
  row: { id: 'r1', applicant_name: 'משה' } as Record<string, unknown> | null,
  deleted: [] as string[],
  updated: [] as Record<string, unknown>[],
  log: [] as Record<string, unknown>[],
  removed: [] as string[],
}))

vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => h.staff,
  forbidden: () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
}))
vi.mock('@/lib/activityLog', () => ({ logActivity: async (_a: unknown, e: Record<string, unknown>) => { h.log.push(e) } }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (t: string) => ({
      select: () => ({
        eq: () => Object.assign(
          Promise.resolve({ data: t === 'financial_aid_documents' ? [
            { file_url: 'https://x/storage/v1/object/public/documents/public-medical/a.pdf' },
            { file_url: 'https://x/storage/v1/object/public/documents/inbound/mail.pdf' },
          ] : [] }),
          { maybeSingle: async () => ({ data: h.row }) },
        ),
      }),
      delete: () => {
        const q = { eq: (_c: string, v: string): Promise<{ error: null }> & typeof q => { h.deleted.push(`${t}:${v}`); return Object.assign(Promise.resolve({ error: null }), q) } }
        return q
      },
      update: (v: Record<string, unknown>) => ({ eq: async () => { h.updated.push(v); return { error: null } } }),
    }),
    storage: { from: () => ({ remove: async (p: string[]) => { h.removed.push(...p); return { error: null } } }) },
  }),
}))

import { POST as del } from '@/app/api/admin/financial-aid/delete/route'
import { POST as upd } from '@/app/api/admin/financial-aid/update/route'

const req = (body: unknown) => ({ json: async () => body }) as never

describe('ניהול בקשת סיוע באדמין', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
    h.staff = { userId: 'u1' }
    h.row = { id: 'r1', applicant_name: 'משה' }
    h.deleted = []; h.updated = []; h.log = []; h.removed = []
  })

  it('מחיקה בלי הרשאה נחסמת ולא מוחקת', async () => {
    h.staff = null
    expect((await del(req({ id: 'r1' }))).status).toBe(403)
    expect(h.deleted).toEqual([])
  })

  it('מחיקה בלי מזהה או של בקשה שלא קיימת נדחית', async () => {
    expect((await del(req({}))).status).toBe(400)
    h.row = null
    expect((await del(req({ id: 'nope' }))).status).toBe(404)
    expect(h.deleted).toEqual([])
  })

  it('מחיקה תקינה מוחקת ורושמת ביומן את תמצית הבקשה', async () => {
    const res = await del(req({ id: 'r1' }))
    expect(res.status).toBe(200)
    expect(h.deleted).toContain('financial_aid_requests:r1')
    // 🔴 14.12: גם ההתכתבות, כתובות התשובה וקבצי הטופס (לא צרופות מייל משותפות)
    expect(h.deleted).toContain('aid_messages:r1')
    expect(h.deleted).toContain('reply_tokens:r1')
    expect(h.removed).toEqual(['public-medical/a.pdf'])
    expect(h.log).toHaveLength(1)
    expect(h.log[0]).toMatchObject({ action: 'financial_aid_deleted', entityId: 'r1', userId: 'u1' })
  })

  it('עריכה בלי הרשאה נחסמת', async () => {
    h.staff = null
    expect((await upd(req({ id: 'r1', fields: { applicant_name: 'x' } }))).status).toBe(403)
    expect(h.updated).toEqual([])
  })

  it('עריכה מתעלמת משדות שאינם ברשימה הסגורה', async () => {
    const res = await upd(req({ id: 'r1', fields: { status: 'approved', amount_approved: 9999 } }))
    expect(res.status).toBe(400)
    expect(h.updated).toEqual([])
    const ok = await upd(req({ id: 'r1', fields: { applicant_name: ' דוד ', status: 'approved' } }))
    expect(ok.status).toBe(200)
    expect(Object.keys(h.updated[0]).sort()).toEqual(['applicant_name', 'updated_at'])
    expect(h.updated[0].applicant_name).toBe('דוד')
  })

  it('עריכה דוחה מייל לא תקין ושומרת שדה ריק כ-null', async () => {
    expect((await upd(req({ id: 'r1', fields: { applicant_email: 'abc' } }))).status).toBe(400)
    expect((await upd(req({ id: 'r1', fields: { applicant_city: '  ' } }))).status).toBe(200)
    expect(h.updated[0].applicant_city).toBeNull()
  })

  it('🔴 14.12: עריכת הבקשה — סוג, סכום, תיאור, רב ובנק', async () => {
    h.row = { id: 'r1', applicant_details: { contacts: { rabbiName: 'x' } } }
    const ok = await upd(req({ id: 'r1', request: { aid_type: 'econ', requested_amount: '5,000', reason: ' סיפור ', referrer: 'הרב', bank: { bankCode: '12', branchCode: '532', account: '123456' } } }))
    expect(ok.status).toBe(200)
    const u = h.updated[0] as Record<string, unknown> & { applicant_details: { bank: Record<string, string>; contacts: unknown } }
    expect(u).toMatchObject({ aid_type: 'econ', requested_amount: 5000, reason: 'סיפור', referrer: 'הרב' })
    expect(u.applicant_details.bank).toMatchObject({ bankCode: '12', branchCode: '532', account: '123456' })
    expect(u.applicant_details.contacts).toEqual({ rabbiName: 'x' }) // שאר הפרטים נשמרים
  })

  it('🔴 14.12: עריכה דוחה סוג לא מוכר ובנק לא תקין', async () => {
    expect((await upd(req({ id: 'r1', request: { aid_type: 'xxx' } }))).status).toBe(400)
    expect((await upd(req({ id: 'r1', request: { bank: { bankCode: '12', branchCode: '', account: '1' } } }))).status).toBe(400)
    expect(h.updated).toEqual([])
  })

  it('עריכה תקינה נרשמת ביומן עם לפני ואחרי', async () => {
    await upd(req({ id: 'r1', fields: { applicant_phone: '0501234567' } }))
    expect(h.log[0]).toMatchObject({ action: 'financial_aid_edited', entityId: 'r1' })
    expect(h.log[0].details).toMatchObject({ after: { applicant_phone: '0501234567' } })
  })
})
