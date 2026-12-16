import { describe, it, expect, beforeEach, vi } from 'vitest'
import { attendFromDigit, attendStatus } from './conference'
import { attendCampaignFields, parseAttendState } from './conferenceAttend'
import { attendTurn } from '@/lib/telephony/matchmakers/conferenceTurn'

describe('attendStatus', () => {
  it('אישר / ביטל / לא ענה / טרם נשלח', () => {
    expect(attendStatus({ attend: 'yes', attend_called_at: null })).toBe('yes')
    expect(attendStatus({ attend: 'no', attend_called_at: '2026-12-16' })).toBe('no')
    expect(attendStatus({ attend: '', attend_called_at: '2026-12-16' })).toBe('no_answer')
    expect(attendStatus({ attend: '', attend_called_at: null })).toBe('not_sent')
  })
  it('רק 1 ו-2 הם תשובה', () => {
    expect(attendFromDigit('1')).toBe('yes')
    expect(attendFromDigit(' 2 ')).toBe('no')
    expect(attendFromDigit('3')).toBeNull()
    expect(attendFromDigit(undefined)).toBeNull()
  })
})

describe('attendTurn (התקשרות חזרה)', () => {
  const names = (r: unknown) => (Array.isArray(r) ? r : [r]).map((x: { type: string; name?: string }) => `${x.type}:${x.name ?? ''}`)
  it('קודם ההודעה המלאה עם הקשה 1/2', () => {
    const t = attendTurn({})
    expect(t.answer).toBeUndefined()
    expect(names(t.result)).toEqual(['simpleMenu:attend'])
    expect((t.result as { enabledKeys: string }).enabledKeys).toBe('1,2')
  })
  it('1 = אישור, 2 = ביטול', () => {
    expect(attendTurn({ attend: '1' }).answer).toBe('yes')
    expect(attendTurn({ attend: '2' }).answer).toBe('no')
  })
  it('בלי הקשה: בקשת ההקשה פעם נוספת, ואז ניתוק בלי תשובה', () => {
    expect(names(attendTurn({ attend: 'ERROR' }).result)).toEqual(['simpleMenu:attend2'])
    expect(attendTurn({ attend: 'ERROR', attend2: '1' }).answer).toBe('yes')
    const end = attendTurn({ attend: 'ERROR', attend2: 'ERROR' })
    expect(end.answer).toBeUndefined()
    expect(names(end.result)).toEqual(['hangup:'])
  })
})

describe('שליחה', () => {
  beforeEach(() => { vi.stubEnv('TECHNOLINE_MATCHMAKERS_SECRET', 'sec9') })
  it('הקשות 1 ו-2 לשלוחת attend עם הסוד, ניסיון מסומן בכותרת', () => {
    const f = attendCampaignFields('https://site.test', ['0501234567'], true)!
    const url = 'apiUrl-https://site.test/api/webhooks/technoline/matchmakers/sec9/attend'
    expect(f['keysAction-1']).toBe(url)
    expect(f['keysAction-2']).toBe(url)
    expect(JSON.parse(f.phones)).toEqual(['0501234567'])
    expect(f.title).toContain('ניסיון')
  })
  it('מצב השליחה: ברירת מחדל סגור', () => {
    expect(parseAttendState(null)).toEqual({ open: false })
    expect(parseAttendState('{"open":true,"phones":5}').open).toBe(true)
  })
})
