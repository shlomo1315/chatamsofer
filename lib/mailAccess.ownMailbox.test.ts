import { describe, it, expect } from 'vitest'
import { opensOwnMailbox } from './mailAccess'
import type { StaffContext } from './apiAuth'

const staff = (o: Partial<StaffContext>) => ({
  userId: 'u', email: 'me@example.com', role: 'secretary', permissions: {}, department: null, mailOnly: false, allowedMailboxes: [], ...o,
}) as StaffContext

describe('מי מסמן כנקרא בפתיחת הודעה', () => {
  it('🔴 מנהל או משתמש ללא הגבלה שמציץ בתיבה של אחרים: לא', () => {
    expect(opensOwnMailbox(staff({ role: 'admin' }), 'box@example.com')).toBe(false)
    expect(opensOwnMailbox(staff({}), 'box@example.com')).toBe(false)
  })
  it('בעל התיבה, גם כשהוא מנהל: כן', () => {
    expect(opensOwnMailbox(staff({ role: 'admin' }), 'ME@example.com')).toBe(true)
  })
  it('מי שהתיבה הוקצתה לו: כן', () => {
    expect(opensOwnMailbox(staff({ allowedMailboxes: ['maternity'] }), 'box@example.com')).toBe(true)
  })
  it('בלי כתובות לא נחשב בעלים', () => {
    expect(opensOwnMailbox(staff({ email: null }), null)).toBe(false)
  })
})
