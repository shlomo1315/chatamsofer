import { describe, it, expect, vi, beforeEach } from 'vitest'

// דחיית בקשת סיוע: נוסח המייל נקבע על ידי המזכירות, והמייל נשלח רק אם אושר
const h = vi.hoisted(() => ({
  mails: [] as { to: string; html: string }[],
  updates: [] as Record<string, unknown>[],
}))

vi.mock('@/lib/apiAuth', () => ({ requirePermission: async () => ({ userId: 'u1' }), forbidden: () => new Response('', { status: 403 }) }))
vi.mock('@/lib/activityLog', () => ({ logActivity: async () => {} }))
vi.mock('@/lib/departments', () => ({ mailFor: () => undefined, AID_DEPT_EMAIL: 'help@chasamsofer.info' }))
// 🔴 13.12.2026: מייל ההחלטה יוצא בשרשור "מגיש הבקשה" (lib/aidInquiry)
vi.mock('@/lib/aidInquiry', () => ({ sendAidApplicantFinal: async (_db: unknown, _id: string, to: string, mail: { html: string }) => { h.mails.push({ to, html: mail.html }); return true } }))
vi.mock('@/lib/sendMail', () => ({ deliverMail: async (to: string, _s: string, html: string) => { h.mails.push({ to, html }) } }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'r1', status: 'pending', applicant_name: 'משה כהן', applicant_email: 'a@b.co', aid_type: 'medical', request_no: 7 } }) }) }),
      update: (v: Record<string, unknown>) => ({ eq: async () => { h.updates.push(v); return { error: null } } }),
    }),
  }),
}))

import { POST } from '@/app/api/admin/financial-aid/decide/route'

const req = (body: unknown) => ({ json: async () => body }) as never
const TEXT = 'נוסח אישי מהמזכירות בלבד'

describe('דחיית בקשת סיוע', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://x'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
    h.mails = []; h.updates = []
  })

  it('תצוגה מקדימה מחזירה את הנוסח המותאם בלי לשמור ובלי לשלוח', async () => {
    const res = await POST(req({ id: 'r1', status: 'rejected', preview: true, customText: TEXT }))
    const body = await res.json()
    expect(body.html).toContain(TEXT)
    expect(h.updates).toEqual([])
    expect(h.mails).toEqual([])
  })

  it('דחייה עם נוסח מותאם שולחת אותו למבקש', async () => {
    const res = await POST(req({ id: 'r1', status: 'rejected', customText: TEXT }))
    expect((await res.json()).mailed).toBe(true)
    expect(h.mails).toHaveLength(1)
    expect(h.mails[0].to).toBe('a@b.co')
    expect(h.mails[0].html).toContain(TEXT)
  })

  it('דחייה עם sendMail=false נשמרת בלי לשלוח מייל', async () => {
    const res = await POST(req({ id: 'r1', status: 'rejected', sendMail: false }))
    expect((await res.json()).mailed).toBe(false)
    expect(h.updates[0]).toMatchObject({ status: 'rejected' })
    expect(h.mails).toEqual([])
  })

  it('נוסח מותאם נחתך ל-3000 תווים ולא נכנס לאישור', async () => {
    const long = 'א'.repeat(5000)
    const res = await POST(req({ id: 'r1', status: 'rejected', preview: true, customText: long }))
    const html = (await res.json()).html as string
    expect(html).toContain('א'.repeat(3000))
    expect(html).not.toContain('א'.repeat(3001))
  })
})
