import { describe, it, expect } from 'vitest'
import { ilDay, hebDayMonth, hebDay, eligibilityOf, eligibilityState, nightsOutside, daysBetween } from './recoveryEligibility'

describe('recoveryEligibility', () => {
  it('יום האישור לפי שעון ישראל, לא UTC', () => {
    // 22:30 UTC = 00:30 בלילה בישראל — כבר היום הבא
    expect(ilDay('2026-12-19T22:30:00Z')).toBe('2026-12-20')
    expect(ilDay('2026-12-20')).toBe('2026-12-20')
    expect(ilDay(null)).toBeNull()
    expect(ilDay('לא תאריך')).toBeNull()
  })

  it('תאריך עברי קצר', () => {
    expect(hebDayMonth('2026-12-20')).toBe('י׳ בטבת')
    expect(hebDayMonth('2027-01-18')).toBe('י׳ בשבט')
    expect(hebDay('2026-12-21')).toBe('י״א')
  })

  it('התחלה מהאישור, סוף 35 יום מהלידה, והארכה מסומנת', () => {
    const el = eligibilityOf({ birth_date: '2026-12-14', approved_at: '2026-12-20T10:00:00Z' })
    expect(el).toEqual({ start: '2026-12-20', end: '2027-01-18', extended: false })
    const ext = eligibilityOf({ birth_date: '2026-11-10', approved_at: null, recovery_end_override: '2026-12-28' })
    expect(ext).toEqual({ start: null, end: '2026-12-28', extended: true })
  })

  it('מצב הזכאות', () => {
    const el = { start: '2026-11-19', end: '2026-12-23', extended: false }
    expect(eligibilityState(el, '2026-12-21')).toMatchObject({ tone: 'soon', label: 'עוד 2 ימים', left: 2 })
    expect(eligibilityState(el, '2026-12-23')).toMatchObject({ tone: 'soon', label: 'היום האחרון' })
    expect(eligibilityState(el, '2026-12-24').tone).toBe('ended')
    expect(eligibilityState({ start: '2026-12-21', end: '2027-01-23', extended: false }, '2026-12-21').tone).toBe('new')
    expect(eligibilityState({ start: '2026-12-01', end: '2027-01-23', extended: false }, '2026-12-21').tone).toBe('ok')
  })

  it('לילות לפני האישור ואחרי הסוף', () => {
    const el = { start: '2026-12-20', end: '2027-01-18', extended: false }
    expect(nightsOutside(['2026-12-16', '2026-12-17', '2026-12-20'], el)).toEqual({ before: ['2026-12-16', '2026-12-17'], after: [] })
    expect(nightsOutside(['2027-01-18', '2027-01-19'], el)).toEqual({ before: [], after: ['2027-01-19'] })
    // רשומה ישנה בלי יום אישור — אין אזהרת "לפני האישור"
    expect(nightsOutside(['2026-12-16'], { ...el, start: null }).before).toEqual([])
  })

  it('הפרש ימים', () => {
    expect(daysBetween('2026-12-21', '2027-01-18')).toBe(28)
  })
})
