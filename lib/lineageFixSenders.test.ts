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

describe('משפט האזהרה המודגש', () => {
  const sub = { at: '2026-11-28T10:00:00Z', token: null, root_node_id: null, reviewer_name: null, chain: [{ generation: 1, name: 'א', relation: 'son' }] }
  const check = { ok: false, failedGeneration: 3, reason: 'בדור 3 נבחר שם שגוי', rows: [{ generation: 3, name: 'ב', ok: false, expected: [] }] }
  it('הנוסח מכיל את המשפט החדש מודגש, ולא את הישן', async () => {
    const { linkReplyText } = await import('./lineageFixRecheck')
    const { FIX_BOLD_WARNING } = await import('./lineageFixSenders')
    const t = linkReplyText(sub as never, check as never)
    expect(t).toContain(`**${FIX_BOLD_WARNING}**`)
    expect(t).not.toContain('ולא להקליד אותם')
    expect(t).not.toContain('יש לבחור מתוך הרשימה שבקישור')
  })
  it('במייל המשפט בתוך strong, ובטקסט הרגיל בלי כוכביות', async () => {
    const { linkReplyText } = await import('./lineageFixRecheck')
    const { FIX_BOLD_WARNING, plainReply } = await import('./lineageFixSenders')
    const text = withRecheckNote(linkReplyText(sub as never, check as never), 't@chasamsofer.info')
    const m = fixStatusEmail({ recipientName: 'כהן', text, link: 'https://x/y' })
    expect(m.html).toContain(`<strong>${FIX_BOLD_WARNING}</strong>`)
    expect(m.html).not.toContain('**')
    expect(plainReply(text)).toContain(FIX_BOLD_WARNING)
    expect(plainReply(text)).not.toContain('**')
  })
})
