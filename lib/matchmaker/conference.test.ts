import { describe, it, expect, vi, beforeEach } from 'vitest'

const perm = vi.fn()
const dbCalls: string[] = []
vi.mock('@/lib/apiAuth', () => ({
  requirePermission: (...a: unknown[]) => perm(...a),
  forbidden: () => new Response(JSON.stringify({ error: 'אין הרשאה' }), { status: 403 }),
  getServiceClient: () => ({
    from: (t: string) => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { value: 'x.wav' }, error: null }) }),
        order: () => ({ limit: async () => { dbCalls.push(`select ${t}`); return { data: [], error: null } } }),
      }),
      upsert: async () => { dbCalls.push(`upsert ${t}`); return { error: null } },
      update: () => { dbCalls.push(`update ${t}`); return { eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }) } },
      delete: () => { dbCalls.push(`delete ${t}`); return { eq: async () => ({ error: null }) } },
    }),
  }),
}))

import { GET, PUT } from '@/app/api/admin/matchmaker-grants/conference/route'
import { PATCH, DELETE } from '@/app/api/admin/matchmaker-grants/conference/registrations/[id]/route'
import { GET as EXPORT } from '@/app/api/admin/matchmaker-grants/conference/export/route'
import { sheetCell, matchesSearch, playableUrl, termsSettingSchema, type ConfRegistration } from './conference'

const ID = '11111111-1111-4111-8111-111111111111'
const ctx = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never

beforeEach(() => { perm.mockReset(); dbCalls.length = 0 })

describe('הרשאות רישום לכנס', () => {
  it('בלי הרשאה: אין צפייה, עריכה, מחיקה, ייצוא או החלפת תקנון', async () => {
    perm.mockResolvedValue(null)
    expect((await GET()).status).toBe(403)
    expect((await PUT(req({ value: '' }))).status).toBe(403)
    expect((await PATCH(req({ phone: '0501234567' }), ctx)).status).toBe(403)
    expect((await DELETE(req({}), ctx)).status).toBe(403)
    expect((await EXPORT()).status).toBe(403)
    expect(dbCalls).toEqual([])
  })
  it('צפייה בלבד: הצפייה מותרת, והעריכה דורשת edit', async () => {
    perm.mockImplementation(async (_s: string, level: string) => (level === 'view' ? { userId: 'u' } : null))
    expect((await GET()).status).toBe(200)
    expect((await DELETE(req({}), ctx)).status).toBe(403)
    expect((await PUT(req({ value: 'a.wav' }))).status).toBe(403)
    expect(perm).toHaveBeenCalledWith('matchmaker_grants', 'edit')
  })
  it('עורך: קלט לא תקין נדחה, תקין נשמר', async () => {
    perm.mockResolvedValue({ userId: 'u', email: 'a@b.c' })
    expect((await PATCH(req({}), ctx)).status).toBe(400)
    expect((await PATCH(req({ phone: '0431234567' }), ctx)).status).toBe(400)
    expect((await PATCH(req({ phone: '0501234567', name_text: 'כהן' }), ctx)).status).toBe(200)
    expect((await DELETE(req({}), { params: Promise.resolve({ id: 'bad' }) })).status).toBe(400)
    expect((await PUT(req({ value: 'javascript:alert(1)' }))).status).toBe(400)
    expect((await PUT(req({ value: 'takanon.wav' }))).status).toBe(200)
    expect(dbCalls).toContain('upsert app_settings')
  })
})

describe('אימות וייצוא', () => {
  it('הקלטת תקנון: ריק, שם קובץ או כתובת https בלבד', () => {
    for (const ok of ['', 'takanon.wav', 'https://cdn.x.com/t.mp3']) expect(termsSettingSchema.safeParse({ value: ok }).success).toBe(true)
    for (const bad of ['http://x.com/t.mp3', 'javascript:alert(1)', '../etc/passwd', '<b>']) expect(termsSettingSchema.safeParse({ value: bad }).success).toBe(false)
  })
  it('הקלטה מושמעת רק מכתובת http(s)', () => {
    expect(playableUrl('https://x/a.wav')).toBe('https://x/a.wav')
    expect(playableUrl('/rec/a.wav')).toBeNull()
    expect(playableUrl('javascript:alert(1)')).toBeNull()
  })
  it('תא שמתחיל בתו נוסחה מנוטרל באקסל', () => {
    expect(sheetCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`)
    expect(sheetCell('0501234567')).toBe('0501234567')
  })
  it('חיפוש לפי נייד, שם או עיר', () => {
    const r: ConfRegistration = { id: '1', phone: '0501234567', caller_phone: '', name_audio: '', city_audio: '', name_text: 'כהן', city_text: 'בני ברק', terms_accepted_at: '', created_at: '', updated_at: '' }
    expect(matchesSearch(r, '1234')).toBe(true)
    expect(matchesSearch(r, 'כהן')).toBe(true)
    expect(matchesSearch(r, 'ברק')).toBe(true)
    expect(matchesSearch(r, 'לוי')).toBe(false)
  })
})
