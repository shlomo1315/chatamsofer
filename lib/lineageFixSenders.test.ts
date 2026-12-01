import { describe, it, expect } from 'vitest'
import { allowedFixSender, withRecheckNote, FIX_DEFAULT_SENDER } from './lineageFixSenders'
import { fixStatusEmail } from './lineageFixRecheck'

describe('שולחי "בדוק מצב תיקון"', () => {
  it('ברירת המחדל היא t', () => {
    expect(FIX_DEFAULT_SENDER).toBe('t@chasamsofer.info')
    expect(allowedFixSender(undefined)).toBe('t@chasamsofer.info')
  })
  it('מקבל כתובת מחלקה ודוחה כתובת זרה', () => {
    expect(allowedFixSender('IGUD@chasamsofer.info')).toBe('igud@chasamsofer.info')
    expect(allowedFixSender('evil@example.com')).toBeNull()
    expect(allowedFixSender(5)).toBeNull()
  })
  it('ההערה נכנסת מעל החתימה עם הכתובת שנבחרה', () => {
    const t = withRecheckNote('שלום רב,\nגוף\nבברכה, איגוד צאצאי החתם סופר', 'g@chasamsofer.info')
    expect(t).toContain('שלחו שוב מייל מסודר לכתובת g@chasamsofer.info עם פירוט מלא ומדויק, ונבדוק זאת שוב.')
    expect(t.endsWith('בברכה, איגוד צאצאי החתם סופר')).toBe(true)
  })
  it('ההערה מופיעה בגוף המייל', () => {
    const text = withRecheckNote('שלום רב,\nגוף\nבברכה, איגוד צאצאי החתם סופר', 't@chasamsofer.info')
    const m = fixStatusEmail({ recipientName: 'כהן', text, link: 'https://x/y', contact: 't@chasamsofer.info' })
    expect(m.html).toContain('לכתובת t@chasamsofer.info עם פירוט')
  })
})
