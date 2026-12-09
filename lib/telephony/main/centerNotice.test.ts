import { describe, it, expect, vi } from 'vitest'
vi.mock('@/lib/apiAuth', () => ({ getServiceClient: () => null }))
import { activeNotice } from './holidaysData'

describe('activeNotice — הודעה דחופה למוקד פגה מעצמה', () => {
  const now = Date.parse('2026-12-09T10:00:00Z')
  it('לפני התפוגה — מושמעת', () => {
    expect(activeNotice({ text: ' אין חלוקה היום ', until: '2026-12-09T22:00:00Z' }, now)).toBe('אין חלוקה היום')
  })
  it('אחרי התפוגה — לא מושמעת', () => {
    expect(activeNotice({ text: 'x', until: '2026-12-09T09:00:00Z' }, now)).toBeNull()
  })
  it('בלי until או בלי טקסט — לא מושמעת', () => {
    expect(activeNotice({ text: 'x' }, now)).toBeNull()
    expect(activeNotice({ text: '  ', until: '2027-01-01' }, now)).toBeNull()
    expect(activeNotice(null, now)).toBeNull()
  })
})
