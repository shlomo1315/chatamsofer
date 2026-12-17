import { describe, it, expect } from 'vitest'
import { isPerUser, readFor, countUnseen, perUserWindowStart, PER_USER_READ_SINCE } from './mailReadState'

describe('mailReadState — "נקרא" אישי לכל משתמש', () => {
  it('מייל חדש: נקרא רק אם המשתמש עצמו פתח, גם אם is_read המשותף true', () => {
    const m = { id: 'a', received_at: '2026-12-17T01:08:00+00:00', is_read: true }
    expect(isPerUser(m.received_at)).toBe(true)
    expect(readFor(m, new Set())).toBe(false)
    expect(readFor(m, new Set(['a']))).toBe(true)
  })
  it('מייל ישן: המצב המשותף נשאר', () => {
    const m = { id: 'b', received_at: '2026-12-10T10:00:00Z', is_read: true }
    expect(isPerUser(m.received_at)).toBe(false)
    expect(readFor(m, new Set())).toBe(true)
    expect(readFor({ ...m, is_read: false }, new Set(['b']))).toBe(false)
  })
  it('ספירה לפי תיבה, בלי מה שנפתח', () => {
    expect(countUnseen([
      { id: '1', to_email: 'y@x' }, { id: '2', to_email: 'y@x' }, { id: '3', to_email: 'k@x' }, { id: '4', to_email: null },
    ], new Set(['2']))).toEqual({ 'y@x': 1, 'k@x': 1 })
  })
  it('חלון הספירה לא מתחיל לפני המעבר', () => {
    expect(perUserWindowStart(Date.parse('2026-12-18T00:00:00Z'))).toBe(PER_USER_READ_SINCE)
    expect(perUserWindowStart(Date.parse('2027-12-18T00:00:00Z')) > PER_USER_READ_SINCE).toBe(true)
  })
})
