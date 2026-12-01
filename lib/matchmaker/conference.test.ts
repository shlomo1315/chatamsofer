import { describe, it, expect, vi, beforeEach } from 'vitest'

const perm = vi.fn()
const dbCalls: string[] = []
vi.mock('@/lib/apiAuth', () => ({
  requirePermission: (...a: unknown[]) => perm(...a),
  forbidden: () => new Response(JSON.stringify({ error: 'אין הרשאה' }), { status: 403 }),
  getServiceClient: () => ({
    from: (t: string) => ({
      select: () => ({ order: () => ({ order: async () => { dbCalls.push(`select ${t}`); return { data: [], error: null } }, limit: async () => ({ data: [], error: null }) }) }),
      update: () => { dbCalls.push(`update ${t}`); return { eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }) } },
      delete: () => { dbCalls.push(`delete ${t}`); return { eq: async () => ({ error: null }) } },
    }),
  }),
}))

import { GET } from '@/app/api/admin/matchmaker-grants/conference/route'
import { PATCH, DELETE } from '@/app/api/admin/matchmaker-grants/conference/registrations/[id]/route'
import { GET as EXPORT } from '@/app/api/admin/matchmaker-grants/conference/export/route'
import { POST as ADD_Q } from '@/app/api/admin/matchmaker-grants/conference/questions/route'
import { questionSchema, sheetCell, matchesSearch } from './conference'

const ID = '11111111-1111-4111-8111-111111111111'
const ctx = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never

beforeEach(() => { perm.mockReset(); dbCalls.length = 0 })

describe('הרשאות רישום לכנס', () => {
  it('בלי הרשאה: אין צפייה, עריכה, מחיקה, ייצוא או הוספת שאלה', async () => {
    perm.mockResolvedValue(null)
    expect((await GET()).status).toBe(403)
    expect((await PATCH(req({ phone: '050' }), ctx)).status).toBe(403)
    expect((await DELETE(req({}), ctx)).status).toBe(403)
    expect((await EXPORT()).status).toBe(403)
    expect((await ADD_Q(req({ text: 'ש', kind: 'record' }))).status).toBe(403)
    expect(dbCalls).toEqual([])
  })
  it('צפייה בלבד: הצפייה מותרת, והעריכה דורשת edit', async () => {
    perm.mockImplementation(async (_s: string, level: string) => (level === 'view' ? { userId: 'u' } : null))
    expect((await GET()).status).toBe(200)
    expect((await DELETE(req({}), ctx)).status).toBe(403)
    expect(perm).toHaveBeenCalledWith('matchmaker_grants', 'edit')
  })
  it('עורך: קלט לא תקין נדחה, תקין נשמר', async () => {
    perm.mockResolvedValue({ userId: 'u', email: 'a@b.c' })
    expect((await PATCH(req({}), ctx)).status).toBe(400)
    expect((await PATCH(req({ answers: { 'לא-מזהה': 'x' } }), ctx)).status).toBe(400)
    expect((await PATCH(req({ phone: '0501234567' }), ctx)).status).toBe(200)
    expect((await DELETE(req({}), { params: Promise.resolve({ id: 'bad' }) })).status).toBe(400)
  })
})

describe('אימות שאלות וייצוא', () => {
  it('שאלה: נוסח חובה, מינימום לא עולה על מקסימום', () => {
    expect(questionSchema.safeParse({ text: '  ', kind: 'record' }).success).toBe(false)
    expect(questionSchema.safeParse({ text: 'ש', kind: 'digits', min_digits: 5, max_digits: 2 }).success).toBe(false)
    expect(questionSchema.safeParse({ text: 'ש', kind: 'other' }).success).toBe(false)
    expect(questionSchema.safeParse({ text: 'ש', kind: 'digits', max_digits: 9 }).success).toBe(true)
  })
  it('תא שמתחיל בתו נוסחה מנוטרל באקסל', () => {
    expect(sheetCell('=HYPERLINK("x")')).toBe(`'=HYPERLINK("x")`)
    expect(sheetCell('0501234567')).toBe('0501234567')
  })
  it('חיפוש לפי טלפון או תשובה', () => {
    const r = { id: '1', phone: '0501234567', answers: { a: 'כהן' }, completed: true, created_at: '', updated_at: '' }
    expect(matchesSearch(r, '1234')).toBe(true)
    expect(matchesSearch(r, 'כהן')).toBe(true)
    expect(matchesSearch(r, 'לוי')).toBe(false)
  })
})
