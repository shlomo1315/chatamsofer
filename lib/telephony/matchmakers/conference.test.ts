import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// מסד בזיכרון: שאלות ונרשמים. מדמה רק את הקריאות שהמטפל משתמש בהן.
type Row = Record<string, unknown>
const store = { questions: [] as Row[], regs: [] as Row[] }
vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: (t: string) => t === 'matchmaker_conference_questions'
      ? { select: () => ({ eq: () => ({ order: () => ({ order: () => ({ limit: async () => ({ data: store.questions, error: null }) }) }) }) }) }
      : {
        upsert: async (row: Row) => {
          const i = store.regs.findIndex((r) => r.call_id === row.call_id)
          if (i >= 0) store.regs[i] = { ...store.regs[i], ...row }; else store.regs.push({ id: `r${store.regs.length}`, ...row })
          return { error: null }
        },
        insert: async (row: Row) => { store.regs.push({ id: `r${store.regs.length}`, ...row }); return { error: null } },
      },
  }),
}))

import { dispatch } from '../index'
import { __resetRateLimits } from '@/lib/rateLimit'

const SECRET = 'mm-secret-9'
const call = (params: Record<string, string>) => dispatch('matchmakers', SECRET, 'menu', { PBXphone: '0501234567', PBXcallId: 'c1', ...params })
const json = (r: { body: unknown }) => JSON.stringify(r.body)

beforeEach(() => {
  process.env.TECHNOLINE_MATCHMAKERS_SECRET = SECRET
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  __resetRateLimits()
  store.regs = []
  store.questions = [
    { id: 'a1', seq: 1, text: 'מה שמך המלא', kind: 'record', max_digits: 10, min_digits: 1 },
    { id: 'a2', seq: 2, text: 'כמה אורחים יגיעו', kind: 'digits', max_digits: 2, min_digits: 1 },
    { id: 'a3', seq: 3, text: 'מספר זהות', kind: 'digits', max_digits: 9, min_digits: 9 },
  ]
})
afterEach(() => { delete process.env.TECHNOLINE_MATCHMAKERS_SECRET; vi.restoreAllMocks() })

describe('רישום לכנס שדכנים בטלפון', () => {
  it('שיחה מלאה: שואל שאלה אחרי שאלה, שומר ומסיים בתודה', async () => {
    const r1 = await call({})
    expect(r1.body).toMatchObject({ type: 'record', name: 'q1' })
    expect(json(r1)).toContain('ברוכים הבאים')
    expect(store.regs).toHaveLength(0)

    const r2 = await call({ q1: 'PATH', PATH_q1: '/rec/1.wav' })
    expect(r2.body).toMatchObject({ type: 'getDTMF', name: 'q2' })
    expect(json(r2)).not.toContain('ברוכים הבאים')

    const r3 = await call({ PATH_q1: '/rec/1.wav', q2: '3' })
    expect(r3.body).toMatchObject({ type: 'getDTMF', name: 'q3' })

    const r4 = await call({ PATH_q1: '/rec/1.wav', q2: '3', q3: '123456789' })
    expect(Array.isArray(r4.body) && r4.body.at(-1)).toEqual({ type: 'hangup' })
    expect(json(r4)).toContain('הפרטים נקלטו')

    expect(store.regs).toHaveLength(1)
    expect(store.regs[0]).toMatchObject({ call_id: 'c1', phone: '0501234567', completed: true, answers: { a1: '/rec/1.wav', a2: '3', a3: '123456789' } })
  })

  it('מתקשר שנותק באמצע: מה שנענה נשמר, לא הושלם, ושיחה חוזרת לא יוצרת כפילות', async () => {
    await call({ PATH_q1: '/rec/1.wav' })
    expect(store.regs).toHaveLength(1)
    expect(store.regs[0]).toMatchObject({ completed: false, answers: { a1: '/rec/1.wav' } })
    await call({ PATH_q1: '/rec/1.wav', q2: '2' })
    expect(store.regs).toHaveLength(1)
    expect(store.regs[0]).toMatchObject({ completed: false, answers: { a1: '/rec/1.wav', a2: '2' } })
  })

  it('שיחות שונות נשמרות בשורות נפרדות', async () => {
    const full = { PATH_q1: '/x', q2: '1', q3: '123456789' }
    await call({ ...full })
    await dispatch('matchmakers', SECRET, 'menu', { ...full, PBXphone: '0527654321', PBXcallId: 'c2' })
    expect(store.regs.map((r) => r.phone)).toEqual(['0501234567', '0527654321'])
  })

  it('שאלות שבוטלו או שהסדר שלהן השתנה: הסדר נקבע בטבלה', async () => {
    store.questions = [store.questions[2], store.questions[1]]
    expect((await call({})).body).toMatchObject({ type: 'getDTMF', name: 'q3' })
  })

  it('בלי שאלות מוגדרות: הרישום סגור ולא נשמר דבר', async () => {
    store.questions = []
    expect(json(await call({}))).toContain('אינו פתוח')
    expect(store.regs).toHaveLength(0)
  })

  it('תשובה ארוכה נחתכת לפני השמירה', async () => {
    await call({ PATH_q1: 'x'.repeat(5000) })
    expect(String(Object.values(store.regs[0].answers as Record<string, string>)[0]).length).toBe(500)
  })

  it('סוד שגוי נדחה ולא שומר דבר', async () => {
    const r = await dispatch('matchmakers', 'wrong', 'menu', { PBXphone: '0501234567', PBXcallId: 'c9', PATH_q1: '/x' })
    expect(r.status).toBe(404)
    expect(store.regs).toHaveLength(0)
  })

  it('סוד של מערכת אחרת לא עובד בשדכנים', async () => {
    process.env.TECHNOLINE_MAIN_SECRET = 'main-secret-1'
    expect((await dispatch('matchmakers', 'main-secret-1', 'menu', {})).status).toBe(404)
    delete process.env.TECHNOLINE_MAIN_SECRET
  })

  it('הגבלת קצב: הצפה ממתקשר אחד נעצרת', async () => {
    let last = ''
    for (let i = 0; i < 205; i++) last = json(await call({ PATH_q1: '/x' }))
    expect(last).toContain('להתקשר שוב מאוחר יותר')
    expect(store.regs.length).toBeLessThanOrEqual(1)
  })
})
