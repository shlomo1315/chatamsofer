import { describe, it, expect } from 'vitest'
import { centersClosedForAll } from './centerDeadline'

// 🔴 02.12: מ-22:00 בדיוק השלוחה אומרת "המערכת סגורה כעת" כבר בפתיחה.
describe('centersClosedForAll', () => {
  const base = '2026-12-02T20:00:00Z' // 22:00 שעון ישראל
  it('דקה לפני — פתוח', () => {
    expect(centersClosedForAll(base, null, new Date('2026-12-02T19:59:00Z'))).toBe(false)
  })
  it('ברגע המועד עצמו — סגור', () => {
    expect(centersClosedForAll(base, null, new Date('2026-12-02T20:00:00Z'))).toBe(true)
  })
  it('מועד מוארך שעוד לא חלף — לא סגור לכולם', () => {
    expect(centersClosedForAll(base, '2026-12-02T22:00:00Z', new Date('2026-12-02T21:00:00Z'))).toBe(false)
  })
  it('גם המוארך חלף — סגור', () => {
    expect(centersClosedForAll(base, '2026-12-02T22:00:00Z', new Date('2026-12-02T22:00:00Z'))).toBe(true)
  })
  it('מוארך מוקדם מהכללי (טעות הקלדה) — לא מונע סגירה', () => {
    expect(centersClosedForAll(base, '2026-12-01T10:00:00Z', new Date('2026-12-02T20:01:00Z'))).toBe(true)
  })
  it('בלי מועד / מועד פגום — פתוח', () => {
    expect(centersClosedForAll(null, null)).toBe(false)
    expect(centersClosedForAll('לא תאריך', null)).toBe(false)
  })
})
