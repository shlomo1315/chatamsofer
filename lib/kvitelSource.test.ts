import { describe, expect, it } from 'vitest'
import { kvitelSource, mailboxLabel, messageIdOf, UNKNOWN_SOURCE } from './kvitelSource'

describe('מקור בקשת קוויטל', () => {
  it('תיבה מוכרת לפי הכתובת', () => {
    expect(mailboxLabel({ to_email: 'k@chasamsofer.info', department: null })).toBe('קוויטלאך')
    expect(mailboxLabel({ to_email: 'Y@chasamsofer.info', department: 'main' })).toBe('עזר יולדות')
    expect(mailboxLabel({ to_email: 'office@chasamsofer.info', department: null })).toBe('משרד ראשי')
  })
  it('בלי כתובת מוכרת: לפי המחלקה, ואחר כך הכתובת עצמה', () => {
    expect(mailboxLabel({ to_email: 'copy@in.chasamsofer.info', department: 'maternity' })).toBe('עזר יולדות')
    expect(mailboxLabel({ to_email: 'copy@in.chasamsofer.info', department: null })).toBe('copy@in.chasamsofer.info')
  })
  it('בלי מייל או בלי כתובת: לא ידוע', () => {
    expect(mailboxLabel(null)).toBe(UNKNOWN_SOURCE)
    expect(mailboxLabel({ to_email: null, department: null })).toBe(UNKNOWN_SOURCE)
    expect(mailboxLabel({ to_email: ' ', department: 'nope' })).toBe(UNKNOWN_SOURCE)
  })
  it('ערוץ שאינו מייל: המקור הוא הערוץ', () => {
    expect(kvitelSource('web', null)).toBe('טופס באתר')
    expect(kvitelSource('phone', null)).toBe('שלוחת טלפון')
    expect(kvitelSource('nedarim', null)).toBe('נדרים')
    expect(kvitelSource('email', { to_email: 'k@chasamsofer.info', department: 'kvitel' })).toBe('קוויטלאך')
  })
  it('message_id בלי סיומת הפיצול', () => {
    expect(messageIdOf('<a@b>#2')).toBe('<a@b>')
    expect(messageIdOf('<a@b>')).toBe('<a@b>')
    expect(messageIdOf(null)).toBeNull()
  })
})
