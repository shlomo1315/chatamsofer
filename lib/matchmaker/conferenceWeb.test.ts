import { describe, it, expect, vi, beforeEach } from 'vitest'
import { conferenceWeb, isWebRegistration, normalizeMobile, webRegistrationRow, webRegistrationSchema } from './conferenceWeb'

// מסד דמה בזיכרון: רק נתוני בדיקה, בלי מסד חי
let rows: Record<string, unknown>[] = []
let insertError: { code?: string; message: string } | null = null
vi.mock('@/lib/rateLimit', () => ({ rateLimit: () => true, clientIp: () => '1.2.3.4' }))
vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_c: string, phone: string) => ({
          maybeSingle: async () => ({ data: rows.find((r) => r.phone === phone) ?? null, error: null }),
        }),
      }),
      insert: async (r: Record<string, unknown>) => {
        if (insertError) return { error: insertError }
        rows.push(r); return { error: null }
      },
    }),
  }),
}))

import { POST } from '@/app/api/conference/register/route'

const req = (body: unknown) => ({ json: async () => body, headers: new Headers() }) as never
const OK = { phone: '050-123 4567', name: '  כהן   משה ', city: 'בני ברק', website: '', consent: true }

beforeEach(() => { rows = []; insertError = null; conferenceWeb.closed = false })

describe('רישום לכנס מהאתר: אימות', () => {
  it('מנרמל נייד בכל כתיב נפוץ', () => {
    expect(normalizeMobile('050-123 4567')).toBe('0501234567')
    expect(normalizeMobile('+972 50 123 4567')).toBe('0501234567')
    expect(normalizeMobile('00972501234567')).toBe('0501234567')
  })
  it('דוחה נייד לא תקין ושדות ריקים', () => {
    expect(webRegistrationSchema.safeParse({ ...OK, phone: '021234567' }).success).toBe(false)
    expect(webRegistrationSchema.safeParse({ ...OK, name: ' ' }).success).toBe(false)
    expect(webRegistrationSchema.safeParse({ ...OK, city: '' }).success).toBe(false)
  })
  it('בלי אישור קבלת צינתוקים אין הרשמה', () => {
    expect(webRegistrationSchema.safeParse({ ...OK, consent: false }).success).toBe(false)
    expect(webRegistrationSchema.safeParse({ ...OK, consent: 'true' }).success).toBe(false)
    const noConsent: Record<string, unknown> = { ...OK }; delete noConsent.consent
    expect(webRegistrationSchema.safeParse(noConsent).success).toBe(false)
  })
  it('השורה מסומנת כרישום מהאתר ומדלגת על התמלול', () => {
    const v = webRegistrationSchema.parse(OK)
    const row = webRegistrationRow(v, 'abc', new Date('2026-12-11T10:00:00Z'))
    expect(row).toEqual({
      call_id: 'web:abc', phone: '0501234567', caller_phone: '', name_text: 'כהן משה', city_text: 'בני ברק',
      terms_accepted_at: '2026-12-11T10:00:00.000Z', transcribed_at: '2026-12-11T10:00:00.000Z',
    })
    expect(isWebRegistration(row)).toBe(true)
    expect(isWebRegistration({ call_id: '12345' })).toBe(false)
    expect(isWebRegistration({ call_id: null })).toBe(false)
  })
})

describe('רישום לכנס מהאתר: API', () => {
  it('21.12: הרישום נסגר — שליחה נדחית בהודעת סגירה ולא נשמרת', async () => {
    conferenceWeb.closed = true
    const res = await POST(req(OK))
    expect(res.status).toBe(410)
    expect((await res.json()).error).toContain('הרישום לכנס נסגר')
    expect(rows).toHaveLength(0)
  })
  it('רישום תקין נשמר לטבלת הנרשמים', async () => {
    const res = await POST(req(OK))
    expect(res.status).toBe(200)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ phone: '0501234567', name_text: 'כהן משה', city_text: 'בני ברק' })
    expect(String(rows[0].call_id)).toMatch(/^web:/)
  })
  it('נייד שכבר רשום (בטלפון או באתר) לא נרשם שוב', async () => {
    rows = [{ phone: '0501234567', call_id: '999' }]
    const res = await POST(req(OK))
    expect(res.status).toBe(409)
    expect((await res.json()).already).toBe(true)
    expect(rows).toHaveLength(1)
  })
  it('מרוץ על אותו נייד מוחזר כ"כבר רשום"', async () => {
    insertError = { code: '23505', message: 'duplicate' }
    const res = await POST(req(OK))
    expect(res.status).toBe(409)
  })
  it('פרטים חסרים מחזירים הודעה ברורה', async () => {
    const res = await POST(req({ ...OK, phone: '123' }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/05/)
  })
  it('בלי אישור צינתוקים: הודעה ברורה ולא נשמר', async () => {
    const res = await POST(req({ ...OK, consent: false }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/צינתוקים/)
    expect(rows).toHaveLength(0)
  })
  it('מלכודת בוטים: מדמה הצלחה ולא שומרת', async () => {
    const res = await POST(req({ ...OK, website: 'spam' }))
    expect(res.status).toBe(200)
    expect(rows).toHaveLength(0)
  })
})
