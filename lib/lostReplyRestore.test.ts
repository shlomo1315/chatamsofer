import { describe, it, expect } from 'vitest'
import {
  parseReplyAddress, isOwnSender, restoredIsRead, withinWindow, plainBodyFromPayload,
  headerValue, senderNameFromHeader, isScanImage, mergeGratitudeBodies, sampleText, cleanBody, copyKey,
} from './lostReplyRestore'

const b64 = (s: string) => Buffer.from(s, 'utf-8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_')
const toText = (h: string) => h.replace(/<[^>]+>/g, '').trim()

describe('parseReplyAddress', () => {
  it('מחלץ סוג וטוקן באותיות קטנות', () => {
    expect(parseReplyAddress('office+mAbCdEf123@chasamsofer.info')).toEqual({ kind: 'm', token: 'abcdef123' })
    expect(parseReplyAddress('"x" <office+gabcdefgh_-1@chasamsofer.info>, y@z.com')).toEqual({ kind: 'g', token: 'abcdefgh_-1' })
  })
  it('מתעלם מכתובת בלי טוקן או מסוג לא מוכר', () => {
    expect(parseReplyAddress('office@chasamsofer.info')).toBeNull()
    expect(parseReplyAddress('office+zabcdefgh@chasamsofer.info')).toBeNull()
    expect(parseReplyAddress('office+gabc@chasamsofer.info')).toBeNull()
    expect(parseReplyAddress(null)).toBeNull()
  })
})

describe('isOwnSender', () => {
  it('מזהה את הדומיין של המשרד', () => {
    expect(isOwnSender('Office@ChasamSofer.info')).toBe(true)
    expect(isOwnSender('a@gmail.com')).toBe(false)
    expect(isOwnSender('a@chasamsofer.info.evil.com')).toBe(false)
  })
})

describe('restoredIsRead', () => {
  const now = new Date('2026-12-13T12:00:00Z')
  it('ישן מ-14 יום ⇒ נקרא, חדש ⇒ לא נקרא', () => {
    expect(restoredIsRead('2026-11-01T00:00:00Z', now)).toBe(true)
    expect(restoredIsRead('2026-12-05T00:00:00Z', now)).toBe(false)
  })
  it('תאריך פגום ⇒ נקרא (לא מדליק חיווי)', () => {
    expect(restoredIsRead('garbage', now)).toBe(true)
  })
})

describe('withinWindow', () => {
  it('30 דקות כברירת מחדל', () => {
    expect(withinWindow('2026-12-01T10:00:00Z', '2026-12-01T10:29:00Z')).toBe(true)
    expect(withinWindow('2026-12-01T10:00:00Z', '2026-12-01T10:31:00Z')).toBe(false)
    expect(withinWindow('bad', '2026-12-01T10:00:00Z')).toBe(false)
  })
})

describe('plainBodyFromPayload', () => {
  it('מעדיף text/plain מתוך multipart מקונן', () => {
    const payload = { mimeType: 'multipart/mixed', parts: [
      { mimeType: 'multipart/alternative', parts: [
        { mimeType: 'text/plain', body: { data: b64('שלום רב') } },
        { mimeType: 'text/html', body: { data: b64('<p>שלום HTML</p>') } },
      ] },
      { mimeType: 'text/plain', filename: 'a.txt', body: { attachmentId: 'x' } },
    ] }
    expect(plainBodyFromPayload(payload, toText)).toBe('שלום רב')
  })
  it('נופל ל-HTML כשאין טקסט', () => {
    const payload = { mimeType: 'text/html', body: { data: b64('<div>תודה רבה</div>') } }
    expect(plainBodyFromPayload(payload, toText)).toBe('תודה רבה')
  })
  it('לא מתייחס לצירוף טקסט כגוף', () => {
    const payload = { mimeType: 'multipart/mixed', parts: [
      { mimeType: 'text/plain', filename: 'n.txt', body: { data: b64('צירוף') } },
    ] }
    expect(plainBodyFromPayload(payload, toText)).toBe('')
  })
})

describe('headers', () => {
  it('headerValue לא רגיש לגודל אותיות', () => {
    expect(headerValue({ headers: [{ name: 'Message-ID', value: ' <a@b> ' }] }, 'message-id')).toBe('<a@b>')
    expect(headerValue({}, 'x')).toBe('')
  })
  it('senderNameFromHeader', () => {
    expect(senderNameFromHeader('"רחל כהן" <r@x.com>')).toBe('רחל כהן')
    expect(senderNameFromHeader('<r@x.com>')).toBe('r@x.com')
    expect(senderNameFromHeader('r@x.com')).toBe('r@x.com')
  })
})

describe('isScanImage', () => {
  it('תמונה גדולה או PDF = מכתב, לוגו קטן לא', () => {
    expect(isScanImage({ filename: 'a.jpg', mimeType: 'image/jpeg', size: 300_000 })).toBe(true)
    expect(isScanImage({ filename: 'image001.png', mimeType: 'image/png', size: 4_000 })).toBe(false)
    expect(isScanImage({ filename: 'a.pdf', mimeType: 'application/pdf', size: 300_000 })).toBe(true)
  })
})

describe('mergeGratitudeBodies', () => {
  it('מאחד בסדר, בלי כפילויות וריקים', () => {
    expect(mergeGratitudeBodies(['תודה', '', 'תודה', 'ברכה'])).toBe('תודה\n\nברכה')
  })
  it('חותך לאורך המרבי', () => {
    expect(mergeGratitudeBodies(['א'.repeat(20_000)]).length).toBe(10_000)
  })
})

describe('cleanBody', () => {
  it('מסיר סימוני כיווניות בקצוות בלבד', () => {
    expect(cleanBody('‏תודה‏ רבה ‫')).toBe('תודה‏ רבה')
  })
})

describe('copyKey', () => {
  it('שני עותקים באותה שנייה ⇒ אותו מפתח', () => {
    expect(copyKey('g', 'abc', '2026-08-12T14:08:59+00:00')).toBe(copyKey('g', 'abc', '2026-08-12T14:08:59.000Z'))
    expect(copyKey('g', 'abc', '2026-08-12T14:08:59Z')).not.toBe(copyKey('g', 'abc', '2026-08-12T14:09:30Z'))
  })
})

describe('sampleText', () => {
  it('מסתיר מיילים ומספרים ארוכים', () => {
    expect(sampleText('כתבתי מ a@b.com טל 0541234567')).toBe('כתבתי מ [מייל] טל [מספר]')
  })
})
