import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

// שליחת שוברי החגים במייל (06.12): שליחה לכולם = עבודת רקע; שורות בודדות = מיידי.
// שני קבצים מצורפים (צבעוני + שחור-לבן), נעילה מפני שליחה כפולה, ונתוני דמה בלבד.
const m = vi.hoisted(() => {
  const settings = new Map<string, string>()
  const updates: { id: string; patch: Record<string, unknown> }[] = []
  const db = {
    settings, updates,
    from: (table: string) => ({
      insert: async (row: { key: string; value: string }) => {
        if (settings.has(row.key)) return { error: { code: '23505' } }
        settings.set(row.key, row.value); return { error: null }
      },
      upsert: async (row: { key: string; value: string }) => { settings.set(row.key, row.value); return { error: null } },
      delete: () => ({ eq: async (_c: string, key: string) => { settings.delete(key); return { error: null } } }),
      select: () => ({
        eq: (_c: string, key: string) => ({
          maybeSingle: async () => table === 'app_settings'
            ? { data: settings.has(key) ? { key, value: settings.get(key) } : null }
            : { data: { name: 'חנוכה', year: 'תשפ״ז', amount_per_family: '250', test_mode: false, test_email: null } },
        }),
      }),
      update: (patch: Record<string, unknown>) => ({
        eq: async (_c: string, id: string) => {
          if (table === 'distribution_recipients') updates.push({ id, patch })
          return { error: null }
        },
      }),
    }),
  }
  return { db, rows: [] as unknown[], deliverMail: vi.fn() }
})
vi.mock('@/lib/apiAuth', () => ({
  unauthorized: () => new Response('no', { status: 401 }),
  getServiceClient: () => m.db,
  requirePermission: async () => ({ email: 'admin@test' }),
}))
vi.mock('@/lib/fetchAllRows', () => ({ fetchAllRows: async () => ({ rows: m.rows }) }))
vi.mock('@/lib/distributionEnabled', () => ({ distributionDisabledError: async () => null }))
vi.mock('@/lib/sendMail', () => ({ deliverMail: m.deliverMail }))
vi.mock('@/lib/holidayVoucherTexts', () => ({ loadHolidayVoucherTexts: async () => ({}) }))
vi.mock('@/lib/holidayVoucher', () => ({
  buildHolidayVoucher: async () => new Uint8Array([1, 2, 3]),
  holidayDistributionLabel: () => 'חנוכה תשפ״ז',
}))

import { GET, POST } from '@/app/api/admin/holiday-voucher/send/route'

const center = { city: 'ירושלים', name: 'ירושלים', address: 'רחוב א', hours: '10-12', phone: null }
const row = (id: string, email: string | null, c: unknown, sentAt: string | null = null) => ({
  id, email_sent_at: sentAt, approval_status: 'approved', center: c,
  beneficiary: { family_name: 'כהן', full_name: id, spouse_name: 'שרה', gender: 'male', id_number: '123456782', email },
})
const post = (body: unknown) => POST({ json: async () => body } as unknown as NextRequest)
const get = () => GET({ nextUrl: new URL('http://x/api?distribution_id=d1') } as unknown as NextRequest)
const jobState = () => JSON.parse(m.db.settings.get('holiday_voucher_job:d1') ?? '{}')

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  m.db.settings.clear(); m.db.updates.length = 0
  m.deliverMail.mockReset().mockResolvedValue({ ok: true, id: 'resend-1' })
  // נתוני דמה: 2 לשליחה, אחד בלי מוקד, אחד בלי מייל, אחד שכבר קיבל.
  m.rows = [
    row('a', 'a@test', center), row('b', 'b@test', center),
    row('c', 'c@test', null), row('d', null, center), row('e', 'e@test', center, '2026-01-01'),
  ]
})

describe('שליחת שוברים במייל', () => {
  it('GET: סטטיסטיקה לחלון האישור', async () => {
    expect(await (await get()).json()).toMatchObject({ total: 5, released: false, withCenter: 4, sendable: 2, alreadySent: 1, noCenter: 1, noEmail: 1 })
  })

  it('בלי confirm → 400 ולא נשלח דבר', async () => {
    expect((await post({ distribution_id: 'd1' })).status).toBe(400)
    expect(m.deliverMail).not.toHaveBeenCalled()
  })

  it('שליחה לכולם = עבודת רקע: מייל אישי עם שני שוברים, סימון מזהה Resend, ושחרור לאזור האישי', async () => {
    m.deliverMail.mockResolvedValueOnce({ ok: true, id: 'r-a' }).mockResolvedValueOnce({ ok: false, error: 'תיבה מלאה' })
    const d = await (await post({ distribution_id: 'd1', confirm: true })).json()
    expect(d).toMatchObject({ background: true, job: { total: 2, skipped: 3 } })
    await vi.waitFor(() => expect(jobState().state).toBe('done'), { timeout: 3000 })
    expect(jobState()).toMatchObject({ sent: 1, failed: 1 })
    const [to, subject, html, attachments] = m.deliverMail.mock.calls[0]
    expect(to).toBe('a@test')
    expect(subject).toContain('משפחת כהן a ושרה')
    expect(html).toContain('לכבוד'); expect(html).toContain('123456782'); expect(html).toContain('חובה להביא את השובר מודפס')
    expect(html).toContain('/api/track/voucher/a/open.gif')
    expect((attachments as { filename: string }[]).map(x => x.filename)).toEqual(['שובר-צבעוני.pdf', 'שובר-שחור-לבן.pdf'])
    expect(m.db.updates.find(u => u.id === 'a')?.patch).toMatchObject({ voucher_mail_id: 'r-a', voucher_mail_status: 'sent' })
    expect(m.db.updates.find(u => u.id === 'b')?.patch).toMatchObject({ voucher_mail_status: 'failed', email_error: 'תיבה מלאה' })
    // הנעילה שוחררה; נשארו סימון השחרור ומצב העבודה
    expect([...m.db.settings.keys()].sort()).toEqual(['holiday_voucher_job:d1', 'holiday_voucher_released:d1'])
  })

  it('שליחה שנייה בזמן שהראשונה רצה → 409, בלי מיילים', async () => {
    m.db.settings.set('holiday_voucher_send_lock:d1', new Date().toISOString())
    const r = await post({ distribution_id: 'd1', confirm: true })
    expect(r.status).toBe(409)
    expect(m.deliverMail).not.toHaveBeenCalled()
  })

  it('מייל בדיקה: נשלח רק לצוות, לא משחרר ולא מסמן אף משפחה', async () => {
    const d = await (await post({ distribution_id: 'd1', confirm: true, test_me: true })).json()
    expect(d).toMatchObject({ ok: true, testSentTo: 'admin@test' })
    expect(m.deliverMail).toHaveBeenCalledTimes(1)
    expect(m.deliverMail.mock.calls[0][0]).toBe('admin@test')
    expect(m.db.settings.has('holiday_voucher_released:d1')).toBe(false)
    expect(m.db.updates).toHaveLength(0)
  })

  it('שליחה לשורות נבחרות: מיידית, ולא משחררת את השוברים באזור האישי', async () => {
    const d = await (await post({ distribution_id: 'd1', confirm: true, ids: ['a'] })).json()
    expect(d).toMatchObject({ sent: 1, failed: 0 })
    expect(m.db.settings.has('holiday_voucher_released:d1')).toBe(false)
  })

  it('נעילה תקועה מלפני שעה לא חוסמת', async () => {
    m.db.settings.set('holiday_voucher_send_lock:d1', new Date(Date.now() - 60 * 60_000).toISOString())
    expect((await post({ distribution_id: 'd1', confirm: true })).status).toBe(200)
    await vi.waitFor(() => expect(m.deliverMail).toHaveBeenCalledTimes(2), { timeout: 3000 })
  })
})
