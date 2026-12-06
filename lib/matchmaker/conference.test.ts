import { describe, it, expect, vi, beforeEach } from 'vitest'

const perm = vi.fn()
const dbCalls: string[] = []
const kick = vi.fn()
vi.mock('@/lib/matchmaker/conferenceTranscribe', () => ({
  kickConferenceTranscribe: (...a: unknown[]) => kick(...a), isTranscribing: () => false, transcribeMany: async () => ({ done: 0, failed: 0 }),
}))
const updates: Record<string, unknown>[] = []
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
      update: (u: Record<string, unknown>) => { dbCalls.push(`update ${t}`); updates.push(u); return { eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }) } },
      delete: () => { dbCalls.push(`delete ${t}`); return { eq: async () => ({ error: null }) } },
    }),
  }),
}))

import { GET } from '@/app/api/admin/matchmaker-grants/conference/route'
import { PATCH, DELETE } from '@/app/api/admin/matchmaker-grants/conference/registrations/[id]/route'
import { GET as EXPORT } from '@/app/api/admin/matchmaker-grants/conference/export/route'
import { sheetCell, matchesSearch, playableUrl, cleanTranscript, regStatus, type ConfRegistration } from './conference'

const ID = '11111111-1111-4111-8111-111111111111'
const ctx = { params: Promise.resolve({ id: ID }) }
const req = (body: unknown) => new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) as never

beforeEach(() => { perm.mockReset(); dbCalls.length = 0; updates.length = 0; kick.mockReset() })

describe('הרשאות רישום לכנס', () => {
  it('בלי הרשאה: אין צפייה, עריכה, מחיקה או ייצוא', async () => {
    perm.mockResolvedValue(null)
    expect((await GET()).status).toBe(403)
    expect((await PATCH(req({ phone: '0501234567' }), ctx)).status).toBe(403)
    expect((await DELETE(req({}), ctx)).status).toBe(403)
    expect((await EXPORT()).status).toBe(403)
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
    expect((await PATCH(req({ phone: '0431234567' }), ctx)).status).toBe(400)
    expect((await PATCH(req({ phone: '0501234567', name_text: 'כהן' }), ctx)).status).toBe(200)
    expect((await DELETE(req({}), { params: Promise.resolve({ id: 'bad' }) })).status).toBe(400)
  })
  it('אישור: נרשם מי אישר ומתי; ביטול אישור מנקה', async () => {
    perm.mockResolvedValue({ userId: 'u', email: 'a@b.c' })
    expect((await PATCH(req({ name_text: 'כהן משה', approve: true }), ctx)).status).toBe(200)
    expect(updates[0]).toMatchObject({ name_text: 'כהן משה', reviewed_by: 'a@b.c' })
    expect(updates[0].reviewed_at).toBeTruthy()
    expect(updates[0]).not.toHaveProperty('approve')
    expect((await PATCH(req({ approve: false }), ctx)).status).toBe(200)
    expect(updates[1]).toMatchObject({ reviewed_at: null, reviewed_by: '' })
  })
})

describe('אימות וייצוא', () => {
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
    const r = reg({ name_text: 'כהן', city_text: 'בני ברק', name_transcript: 'כהן משה.' })
    expect(matchesSearch(r, '1234')).toBe(true)
    expect(matchesSearch(r, 'משה')).toBe(true)
    expect(matchesSearch(r, 'כהן')).toBe(true)
    expect(matchesSearch(r, 'ברק')).toBe(true)
    expect(matchesSearch(r, 'לוי')).toBe(false)
  })
})

function reg(over: Partial<ConfRegistration> = {}): ConfRegistration {
  return {
    id: '1', call_id: 'c1', phone: '0501234567', caller_phone: '', name_audio: '', city_audio: '', name_text: '', city_text: '',
    terms_accepted_at: '', created_at: '', updated_at: '', name_file_id: '', city_file_id: '', name_storage: '', city_storage: '',
    name_transcript: null, city_transcript: null, city_suggested: '', transcribed_at: null, transcribe_error: '', reviewed_at: null, reviewed_by: '',
    ...over,
  }
}

describe('מצב ותמלול', () => {
  it('מצב השורה: ממתין → לבדיקה → אושר; תקלה גוברת על ממתין', () => {
    expect(regStatus(reg())).toBe('pending')
    expect(regStatus(reg({ transcribe_error: 'x' }))).toBe('error')
    expect(regStatus(reg({ transcribed_at: '2026-12-07' }))).toBe('review')
    expect(regStatus(reg({ transcribed_at: '2026-12-07', reviewed_at: '2026-12-07' }))).toBe('approved')
  })
  it('ניקוי תמלול: בלי נקודה בסוף ורווחים כפולים', () => {
    expect(cleanTranscript('פרלמוטר  יואל.')).toBe('פרלמוטר יואל')
    expect(cleanTranscript('ירושלים.')).toBe('ירושלים')
    expect(cleanTranscript(null)).toBe('')
  })
})
