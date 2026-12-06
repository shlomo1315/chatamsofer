import { describe, it, expect } from 'vitest'
import { isAwaitingFix } from './awaitingFix'

// "ממתין לתיקון" (שלמה, 06.12): נשלח בירור ולא טופל ⇒ אין הגשות.
describe('isAwaitingFix', () => {
  const sent = '2026-12-01T10:00:00Z'
  it('ממתין להשלמת מסמכים — ממתין לתיקון', () => {
    expect(isAwaitingFix({ eligibility_status: 'docs_pending' })).toBe(true)
  })
  it('בדיקה מעמיקה + נשלח בירור ולא השיב — ממתין לתיקון', () => {
    expect(isAwaitingFix({ eligibility_status: 'deep_review', lineage_link_sent_at: sent })).toBe(true)
  })
  it('השיב אחרי הבירור — משוחרר; תשובה ישנה (לפני הבירור האחרון) — לא נחשבת', () => {
    expect(isAwaitingFix({ eligibility_status: 'deep_review', lineage_link_sent_at: sent, lineage_inquiry_returned_at: '2026-12-02T00:00:00Z' })).toBe(false)
    expect(isAwaitingFix({ eligibility_status: 'deep_review', lineage_link_sent_at: sent, lineage_inquiry_returned_at: '2026-11-01T00:00:00Z' })).toBe(true)
  })
  it('בדיקה מעמיקה בלי בירור, החזיר מסמכים, מאושר או ממתין רגיל — לא ממתין לתיקון', () => {
    expect(isAwaitingFix({ eligibility_status: 'deep_review' })).toBe(false)
    expect(isAwaitingFix({ eligibility_status: 'docs_returned' })).toBe(false)
    expect(isAwaitingFix({ eligibility_status: 'approved', lineage_link_sent_at: sent })).toBe(false)
    expect(isAwaitingFix({ eligibility_status: 'pending', lineage_link_sent_at: sent })).toBe(false)
    expect(isAwaitingFix(null)).toBe(false)
  })
})
