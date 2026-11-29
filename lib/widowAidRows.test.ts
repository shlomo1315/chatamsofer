import { describe, it, expect } from 'vitest'
import { aidStatusToWidow, aidRowToWidowRequest } from './widowAidRows'

describe('בקשות אלמנות מתור הסיוע', () => {
  it('בדיקה מעמיקה וחדשה נספרות כממתינות', () => {
    expect(aidStatusToWidow('deep_review')).toBe('pending')
    expect(aidStatusToWidow('pending')).toBe('pending')
  })
  it('בירור והמתנה למנהל הן "בטיפול", והחלטות נשמרות', () => {
    expect(aidStatusToWidow('inquiry')).toBe('in_progress')
    expect(aidStatusToWidow('awaiting_decision')).toBe('in_progress')
    expect(aidStatusToWidow('approved')).toBe('approved')
    expect(aidStatusToWidow('rejected')).toBe('rejected')
  })
  it('שורה מהתור מקבלת קישור לטיפול ותווית יתומים', () => {
    const r = aidRowToWidowRequest({ id: 'a1', beneficiary_id: 'b1', aid_type: 'orphans', reason: 'סיבה', requested_amount: 500, status: 'deep_review', created_at: '2026-11-29T10:00:00Z' })
    expect(r.aidHref).toBe('/admin/financial-aid/a1')
    expect(r.aidType).toBe('orphans')
    expect(r.amount).toBe(500)
    expect(r.description).toBe('סיבה')
  })
})
