import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest'
import { responseError } from './clientError'

// מסד דמה בזיכרון: רק נתוני בדיקה, בלי מסד חי
let rows: Record<string, unknown>[] = []
let insertError: { code?: string; message: string } | null = null
let throwOnSelect = false
let codeSent = true

vi.mock('@/lib/matchmaker/loginCode', () => ({ issueLoginCode: vi.fn(async () => codeSent) }))
vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: () => ({
      select: () => {
        if (throwOnSelect) throw new Error('fetch failed')
        return { or: () => ({ limit: async () => ({ data: rows, error: null }) }) }
      },
      insert: (r: Record<string, unknown>) => ({
        select: () => ({
          single: async () => {
            if (insertError) return { data: null, error: insertError }
            const created = { id: 'm1', first_name: r.first_name, email: r.email }
            rows.push(r); return { data: created, error: null }
          },
        }),
      }),
    }),
  }),
}))

import { POST } from '@/app/api/matchmakers/register/route'

// נתוני דמה באותו מבנה כמו ההרשמה שנכשלה (סניף בן 3 ספרות, חשבון בן 7, תאריך מהבורר)
const REG = {
  first_name: 'בדיקה', last_name: 'בדיקה', id_number: '000000018', phone: '0500000000', email: 'test@example.com',
  address: 'רחוב הבדיקה 1', city: 'מודיעין עילית', birth_date: '1986-04-01', circle: 'בדיקה',
  bank_name: 'לאומי', bank_branch: '100', bank_account: '1234567', website: '',
}
let ip = 0
const req = (body: unknown) => ({
  json: async () => body, headers: new Headers({ 'x-forwarded-for': `10.0.0.${++ip}` }),
}) as never

beforeAll(() => { process.env.MATCHMAKER_SECRET = 'test-secret' })
beforeEach(() => { rows = []; insertError = null; throwOnSelect = false; codeSent = true })

describe('הרשמת שדכן', () => {
  it('הרשמה תקינה: ההרשמה נשמרת והקוד נשלח', async () => {
    const res = await POST(req(REG))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, email: 'test@example.com' })
    expect(rows).toHaveLength(1)
    expect(rows[0].id_enc).not.toBe('000000018') // ת"ז ומספר חשבון נשמרים מוצפנים
  })

  it('כפילות מחזירה הודעה ברורה', async () => {
    rows = [{ id: 'x' }]
    const res = await POST(req(REG))
    expect(res.status).toBe(409)
    expect((await res.json()).exists).toBe(true)
  })

  it('כשל בשמירה מחזיר הודעה ברורה ב-JSON', async () => {
    insertError = { code: '42501', message: 'denied' }
    const res = await POST(req(REG))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/שמירת ההרשמה נכשלה/)
  })

  it('חריגה לא צפויה עדיין מחזירה JSON עם הודעה', async () => {
    throwOnSelect = true
    const res = await POST(req(REG))
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/תקלה זמנית/)
  })

  it('כשל בשליחת הקוד מחזיר הודעה ברורה', async () => {
    codeSent = false
    const res = await POST(req(REG))
    expect(res.status).toBe(502)
    expect((await res.json()).error).toMatch(/שליחת הקוד נכשלה/)
  })
})

describe('הודעת שגיאה בטופס', () => {
  it('הודעת השרת עוברת כמו שהיא', () => {
    expect(responseError(400, { error: 'תעודת זהות לא תקינה' })).toBe('תעודת זהות לא תקינה')
  })
  it('בלי גוף מהשרת: הודעה לפי הסטטוס, לעולם לא "שגיאה" ריקה', () => {
    expect(responseError(403, {})).toMatch(/נחסמה בדרך/)
    expect(responseError(418, null)).toMatch(/נחסמה בדרך/)
    expect(responseError(502, {})).toMatch(/תקלה זמנית בשרת \(502\)/)
    expect(responseError(404, {})).toMatch(/קוד 404/)
  })
})
