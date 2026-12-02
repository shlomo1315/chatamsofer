import { describe, it, expect } from 'vitest'
import { ownMailboxOnlyHit } from './personalForward'

// 🔴 02.12: t@ עברה לחשבון Google משלה — אין יותר הפניה לג'ימייל האישי.
describe('ownMailboxOnlyHit', () => {
  it('מייל ל-t@ בלבד — מזוהה (והמערכת מתעלמת ממנו)', () => {
    expect(ownMailboxOnlyHit(['copy@in.chasamsofer.info', 't@chasamsofer.info'])).toBe('t@chasamsofer.info')
    expect(ownMailboxOnlyHit(['T@chasamsofer.info'])).toBe('t@chasamsofer.info')
  })

  it('מייל ל-t@ וגם ל-office@ — ממשיך לטיפול הרגיל', () => {
    expect(ownMailboxOnlyHit(['t@chasamsofer.info', 'office@chasamsofer.info'])).toBeNull()
  })

  it('מייל שלא נשלח ל-t@ — לא מושפע', () => {
    expect(ownMailboxOnlyHit(['y@chasamsofer.info'])).toBeNull()
    expect(ownMailboxOnlyHit([])).toBeNull()
  })
})
