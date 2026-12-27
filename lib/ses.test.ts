import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import net from 'node:net'
import { createHash, generateKeyPairSync, createSign } from 'node:crypto'
import nodemailer from 'nodemailer'
import { bulkProvider, isSesThrottle, sendViaSes, sesMessageId, setSesTransportForTest } from './sesMailer'
import { isSnsUrl, mapSesEvent, snsStringToSign, verifySns } from './sesEvents'

const settings = (value: unknown, error: unknown = null) => ({
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: value === undefined ? null : { value }, error }) }) }) }),
}) as never

describe('המתג בין הספקים', () => {
  it('ברירת המחדל וערך לא מוכר = Resend', async () => {
    expect(await bulkProvider(settings(undefined))).toBe('resend')
    expect(await bulkProvider(settings('amazon'))).toBe('resend')
    expect(await bulkProvider(settings('"ses"'))).toBe('ses')
    expect(await bulkProvider(settings('ses-test'))).toBe('ses-test')
  })
  it('תקלת מסד לא בוחרת ספק', async () => {
    await expect(bulkProvider(settings(undefined, { message: '502' }))).rejects.toThrow('502')
  })
})

describe('שליחה אמיתית מול שרת SMTP מקומי', () => {
  let server: net.Server, received = '', reply = '250 Ok 0107abc-000000'
  beforeEach(async () => {
    received = ''; reply = '250 Ok 0107abc-000000'
    server = net.createServer(s => {
      let data = false, buf = ''
      s.setEncoding('latin1'); s.write('220 test\r\n'); s.on('error', () => {})
      s.on('data', (c: string) => {
        buf += c
        if (data) { if (buf.endsWith('\r\n.\r\n')) { received = buf; buf = ''; data = false; if (reply) s.write(reply + '\r\n'); else s.destroy() } return }
        for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2)
          if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n') } else if (/^QUIT/i.test(line)) s.end('221 bye\r\n')
          else s.write('250 ok\r\n')
        }
      })
    })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
    setSesTransportForTest(nodemailer.createTransport({ host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, ignoreTLS: true }))
  })
  afterEach(() => { setSesTransportForTest(null); server.close() })

  const mail = { from: 'גיליון <d@example.com>', to: 'u@example.com', subject: 'פרשת ויחי', html: '<p>שלום</p>', text: 'שלום', headers: { 'List-Unsubscribe': '<https://e.com/u>' } }

  it('שני הקבצים מגיעים שלמים, עם שם בעברית, כותרת ההסרה ומזהה לדיווחים', async () => {
    const files = [Buffer.alloc(300_001, 7), Buffer.from(Array.from({ length: 200_003 }, (_, i) => i % 251))]
    const res = await sendViaSes({ ...mail, attachments: [{ filename: 'גיליון.pdf', content: files[0] }, { filename: 'היכלות.pdf', content: files[1] }] })
    expect(res).toEqual({ data: { id: '0107abc-000000' }, error: null })
    expect(received).toMatch(/X-SES-CONFIGURATION-SET: chasamsofer-bulk/i)
    expect(received).toMatch(/List-Unsubscribe: <https:\/\/e\.com\/u>/)
    const parts = received.split(/Content-Type: application\/pdf/).slice(1)
      .map(p => Buffer.from(p.slice(p.indexOf('\r\n\r\n') + 4).split('\r\n--')[0], 'base64'))
    const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
    expect(parts.map(sha)).toEqual(files.map(sha))
  })
  it('חריגה מקצב מסומנת להמתנה, דחייה רגילה ומכסה יומית הן כישלון', async () => {
    reply = '454 Throttling failure: Maximum sending rate exceeded.'
    expect((await sendViaSes(mail)).error?.statusCode).toBe(429)
    reply = '554 Message rejected: Email address is not verified.'
    const r = await sendViaSes(mail)
    expect(r.error?.message).toMatch(/not verified/)
    expect(r.error?.statusCode).toBeUndefined()
    expect(isSesThrottle('454 Throttling failure: Daily message quota exceeded.')).toBe(false)
    expect(sesMessageId('250 2.0.0 queued')).toBeNull()
  })
  it('ניתוק אחרי שהמייל הגיע כולו = לא ודאי; שרת לא זמין = לא נשלח', async () => {
    const att = [{ filename: 'a.pdf', content: Buffer.alloc(200_000, 1) }]
    reply = ''
    const r = await sendViaSes({ ...mail, attachments: att })
    expect(r.error?.uncertain).toBe(true)
    setSesTransportForTest(nodemailer.createTransport({ host: '127.0.0.1', port: 1, ignoreTLS: true }))
    const down = await sendViaSes({ ...mail, attachments: att })
    expect(down.error).toBeTruthy()
    expect(down.error?.uncertain).toBeUndefined()
  })
})

describe('דיווחי SES', () => {
  const ev = (o: object) => mapSesEvent({ mail: { messageId: 'm1' }, ...o })
  it('ממופים לאותם סוגים כמו Resend', () => {
    expect(ev({ eventType: 'Delivery' })?.type).toBe('email.delivered')
    expect(ev({ eventType: 'Bounce', bounce: { bounceType: 'Permanent' } })?.data).toEqual({ bounce: { type: 'Permanent', subType: undefined } })
    expect(ev({ eventType: 'Reject', reject: { reason: 'Bad content' } })?.data).toMatchObject({ provider: 'Amazon', failed: { reason: 'Bad content' } })
    expect(ev({ eventType: 'Send' })).toBeNull()
    expect(mapSesEvent({ eventType: 'Delivery' })).toBeNull()
  })
  it('כתובות של SNS בלבד', () => {
    expect(isSnsUrl('https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-ab12.pem', true)).toBe(true)
    expect(isSnsUrl('https://sns.eu-central-1.amazonaws.com.evil.com/SimpleNotificationService-ab12.pem', true)).toBe(false)
    expect(isSnsUrl('https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-ab12.pem?x=1', true)).toBe(false)
    expect(isSnsUrl('http://sns.eu-central-1.amazonaws.com/')).toBe(false)
  })
  it('נושא אחר, תעודה מכתובת זרה או תעודה פגומה נדחים', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const m = { Type: 'Notification', MessageId: '1', TopicArn: 'arn:t', Message: '{}', Timestamp: 'x', SignatureVersion: '2', SigningCertURL: 'https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-a.pem', Signature: '' }
    m.Signature = createSign('RSA-SHA256').update(snsStringToSign(m)).sign(privateKey, 'base64')
    expect(await verifySns(m, 'arn:other', async () => '')).toBe(false)
    expect(await verifySns({ ...m, SigningCertURL: 'https://evil.com/a.pem' }, 'arn:t', async () => '')).toBe(false)
    expect(await verifySns(m, 'arn:t', async () => 'לא תעודה')).toBe(false)
  })
})
