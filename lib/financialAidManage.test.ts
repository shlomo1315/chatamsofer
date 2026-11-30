import { describe, it, expect, vi, beforeEach } from 'vitest'

// מחיקה ועריכה של בקשת סיוע באדמין: הרשאה, אימות קלט, ורישום ביומן
const h = vi.hoisted(() => ({
  staff: { userId: 'u1' } as { userId: string } | null,
  row: { id: 'r1', applicant_name: 'משה' } as Record<string, unknown> | null,
  deleted: [] as string[],
  updated: [] as Record<string, unknown>[],
  log: [] as Record<string, unknown>[],
}))

vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => h.staff,
  forbidden: () => new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
}))
vi.mock('@/lib/activityLog', () => ({ logActivity: async (_a: unknown, e: Record<string, unknown>) => { h.log.push(e) } }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.row }) }) }),
      delete: () => ({ eq: async (_c: string, id: string) => { h.deleted.push(id); return { error: null } } }),
      update: (v: Record<string, unknown>) => ({ eq: async () => { h.updated.push(v); return { error: null } } }),
    }),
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
    h.deleted = []; h.updated = []; h.log = []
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
    expect(h.deleted).toEqual(['r1'])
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

  it('עריכה תקינה נרשמת ביומן עם לפני ואחרי', async () => {
    await upd(req({ id: 'r1', fields: { applicant_phone: '0501234567' } }))
    expect(h.log[0]).toMatchObject({ action: 'financial_aid_edited', entityId: 'r1' })
    expect(h.log[0].details).toMatchObject({ after: { applicant_phone: '0501234567' } })
  })
})
