import { describe, it, expect } from 'vitest'
import { scopeAutoRejected, type AutoRejRow } from './autoRejectedApproval'
import { outOfRefReason } from '@/lib/outOfRefReason'

const AUTO = outOfRefReason(4, 'פלוני')
const r = (id: string, approval_status: string, auto: boolean, center = true, card = false): AutoRejRow => ({
  id, approval_status, center_id: center ? 'c' : null, card_number: card ? '123' : null,
  eligibility_status: 'rejected', deep_review_reason: auto ? AUTO : 'נדחה ע"י המשרד',
})

describe('אישור הנדחים אוטומטית בחלוקה (16.12)', () => {
  it('רק אוטומטי; ממתין יאושר, מאושר נספר, "נדחה" בחלוקה בנפרד, ידני לא נוגעים', () => {
    const s = scopeAutoRejected([
      r('a', 'pending', true), r('b', 'approved', true, false, true), r('c', 'rejected', true),
      r('d', 'pending', false), r('e', 'pending', true, false),
    ])
    expect(s.pendingIds).toEqual(['a', 'e'])
    expect(s.rowRejectedIds).toEqual(['c'])
    expect(s.counts).toEqual({ auto: 4, alreadyApproved: 1, willApprove: 2, rowRejected: 1, noCenter: 2, withCard: 1, manual: 1 })
  })
})
