import { describe, expect, it } from 'vitest'
import { pickRejectNoticeTargets, type NoticeBen } from './lineageRejectNotice'
import { lineageRejectedEmail } from './emailTemplates'

const ben = (id: string, email: string | null, status = 'rejected'): NoticeBen =>
  ({ id, email, eligibility_status: status, full_name: 'משה כהן', family_name: 'כהן' })

describe('pickRejectNoticeTargets', () => {
  it('שולח רק לנדחים עם מייל תקין, פעם אחת לכרטסת ולכתובת', () => {
    const r = pickRejectNoticeTargets([
      ben('1', 'a@x.com'),
      ben('1', 'a@x.com'),
      ben('2', ' A@X.com‏'),        // אותה כתובת אחרי ניקוי
      ben('3', 'not-an-email'),
      ben('4', 'b@x.com', 'pending'),
      ben('5', 'c@x.com'),
    ], new Set(['5']))
    expect(r.send.map(s => [s.id, s.email])).toEqual([['1', 'a@x.com']])
    expect(Object.fromEntries(r.skipped.map(s => [s.id, s.reason]))).toEqual({
      '2': 'אותו מייל כבר בשליחה', '3': 'אין מייל תקין', '4': 'לא במצב נדחה', '5': 'כבר נשלח',
    })
  })
})

describe('lineageRejectedEmail', () => {
  it('כולל את הנוסח "לא קיים כזה דור" ואת הסיבה, מנוקים מ-HTML', () => {
    const m = lineageRejectedEmail({ recipientName: 'כהן', reason: 'אין <b>כזה</b> בן' })
    expect(m.html).toContain('לא קיים כזה דור בצאצאי החתם סופר')
    expect(m.html).toContain('אין &lt;b&gt;כזה&lt;/b&gt; בן')
    expect(m.html).toContain('mailto:igud@chasamsofer.info')
    expect(m.subject).toBeTruthy()
  })
  it('בלי סיבה — אין כותרת סיבה ריקה', () => {
    expect(lineageRejectedEmail({ recipientName: 'כהן', reason: '' }).html).not.toContain('פירוט מצוות הבדיקה')
  })
})
