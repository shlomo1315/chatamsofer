import { describe, it, expect } from 'vitest'
import { summarizeMonthly, israelMonth, monthBack, clampMonths, type MonthlyRaw } from './maternityMonthly'

const NOW = new Date('2026-12-30T12:00:00Z')
const row = (o: Partial<MonthlyRaw>): MonthlyRaw => ({ status: 'active', birth_type: 'live', created_at: '2026-11-10T10:00:00Z', ...o })

describe('פילוח חודשי של יולדות', () => {
  it('הממוצע על חודשים מלאים בלבד, והחודש הנוכחי בנפרד', () => {
    const s = summarizeMonthly([
      row({ created_at: '2026-10-05T10:00:00Z' }),
      row({}), row({}), row({}),
      row({ created_at: '2026-12-05T10:00:00Z' }),
    ], 2, NOW)
    expect(s.months.map(m => [m.month, m.requests])).toEqual([['2026-10', 1], ['2026-11', 3]])
    expect(s.average.requests).toBe(2)
    expect(s.current).toMatchObject({ month: '2026-12', requests: 1 })
  })

  it('מפריד בין בית החלמה לכרטיס מזון; ריק = ביקשה', () => {
    const s = summarizeMonthly([
      row({ wants_recovery: false, wants_food_card: true }),
      row({ wants_recovery: true, wants_food_card: false }),
      row({}),
      row({ birth_type: 'silent' }),
    ], 1, NOW)
    expect(s.months[0]).toMatchObject({ requests: 4, askedRecovery: 2, askedCard: 3 })
  })

  it('בקשה שבוטלה לא נספרת, אבל כרטיס שכבר נטען כן', () => {
    const s = summarizeMonthly([row({
      status: 'cancelled', card_load_status: 'unloaded', card_loaded_at: '2026-11-12T10:00:00Z', card_load_amount: '600',
    })], 1, NOW)
    expect(s.months[0]).toMatchObject({ requests: 0, askedCard: 0, cardsLoaded: 1, cardsAmount: 600 })
  })

  it('טעינה נספרת בחודש הטעינה ולא בחודש הבקשה, וטעינה שנכשלה לא נספרת', () => {
    const s = summarizeMonthly([
      row({ created_at: '2026-10-30T10:00:00Z', card_load_status: 'loaded', card_loaded_at: '2026-11-02T10:00:00Z', card_load_amount: 600 }),
      row({ card_load_status: 'failed', card_loaded_at: '2026-11-02T10:00:00Z', card_load_amount: 600 }),
    ], 2, NOW)
    expect(s.months.map(m => m.cardsLoaded)).toEqual([0, 1])
    expect(s.average.cardsAmount).toBe(300)
  })

  it('גבול החודש לפי שעון ישראל, ומעבר שנה', () => {
    expect(israelMonth('2026-11-30T22:30:00Z')).toBe('2026-12')
    expect(monthBack('2027-01', 1)).toBe('2026-12')
    expect(monthBack('2026-12', 12)).toBe('2025-12')
  })

  it('מספר חודשים לא תקין = ברירת מחדל', () => {
    expect(clampMonths('x')).toBe(4)
    expect(clampMonths(0)).toBe(4)
    expect(clampMonths(99)).toBe(24)
  })
})
