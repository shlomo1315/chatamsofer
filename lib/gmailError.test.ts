import { describe, it, expect } from 'vitest'
import { gmailErrorMessage, isGmailAuthExpired, GMAIL_RECONNECT_MESSAGE } from './gmailError'

describe('gmailErrorMessage', () => {
  it('invalid_grant מגוגל מתורגם להודעה בעברית עם הוראת חיבור מחדש', () => {
    const e = Object.assign(new Error('invalid_grant'), { response: { data: { error: 'invalid_grant' } } })
    expect(isGmailAuthExpired(e)).toBe(true)
    expect(gmailErrorMessage(e, 'שגיאה')).toBe(GMAIL_RECONNECT_MESSAGE)
  })

  it('גם חשבון שלא חובר כלל מקבל את אותה הנחיה', () => {
    expect(gmailErrorMessage(new Error('Gmail not connected'), 'שגיאה')).toBe(GMAIL_RECONNECT_MESSAGE)
  })

  it('שגיאה אחרת נשארת כמו שהיא, ובלי הודעה מקבלים ברירת מחדל', () => {
    expect(gmailErrorMessage(new Error('quota'), 'שגיאה')).toBe('quota')
    expect(gmailErrorMessage('x', 'שגיאה בשליחת המייל')).toBe('שגיאה בשליחת המייל')
  })
})
