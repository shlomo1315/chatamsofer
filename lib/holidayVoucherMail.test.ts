import { describe, it, expect, vi, beforeEach } from 'vitest'

const fx = vi.hoisted(() => ({
  dist: null as null | { id: string; test_mode?: boolean; test_email?: string | null },
  bens: [] as { id: string; id_number: string | null; spouse_id_number: string | null; email: string | null }[],
  voucher: null as unknown,
  locks: new Set<string>(),
  sent: [] as { to: string; subject: string; html: string; attachments?: unknown[] }[],
  sendOk: true,
  updated: [] as { table: string; patch: unknown }[],
}))

vi.mock('@/lib/sendMail', () => ({
  deliverMail: vi.fn(async (to: string, subject: string, html: string, attachments?: unknown[]) => {
    fx.sent.push({ to, subject, html, attachments })
    return fx.sendOk ? { ok: true } : { ok: false, error: 'boom' }
  }),
}))
vi.mock('@/lib/departments', () => ({ mailFor: () => ({ department: 'holidays' }) }))
vi.mock('@/lib/holidayDistributions', () => ({ getLiveDistribution: async () => fx.dist }))
vi.mock('@/lib/holidayVoucherFor', () => ({ holidayVoucherFor: async () => fx.voucher }))

import { parseVoucherSubject, handleHolidayVoucherMail, VOUCHER_MAIL_TEXT } from './holidayVoucherMail'

function db() {
  return {
    from(table: string) {
      return {
        insert: async (row: { key: string }) => {
          if (fx.locks.has(row.key)) return { error: { message: 'duplicate' } }
          fx.locks.add(row.key); return { error: null }
        },
        delete: () => ({ eq: async (_c: string, key: string) => { fx.locks.delete(key); return {} } }),
        select: () => ({ ilike: () => ({ limit: async () => ({ data: fx.bens }) }) }),
        update: (patch: unknown) => ({ eq: async () => { fx.updated.push({ table, patch }); return {} } }),
      }
    },
  } as never
}

const OK_VOUCHER = {
  ok: true, pdf: new Uint8Array([1, 2]), recipientId: 'r1', centerLabel: 'ירושלים · מוקד א',
  center: { city: 'ירושלים', name: 'מוקד א', address: 'רחוב 1', hours: 'א-ה', phone: null },
  familyName: 'כהן', email: 'a@b.com',
}

beforeEach(() => {
  fx.dist = { id: 'd1' }
  fx.bens = [{ id: 'b1', id_number: '000000018', spouse_id_number: 'AB12345', email: 'A@b.com ' }]
  fx.voucher = OK_VOUCHER
  fx.locks.clear(); fx.sent = []; fx.updated = []; fx.sendOk = true
})

let n = 0
const mail = (subject: string, fromEmail = 'a@b.com') =>
  handleHolidayVoucherMail(db(), { fromEmail, subject, stableId: `m${++n}` })

describe('parseVoucherSubject', () => {
  it('ת"ז תקינה, גם עם רווחים וסימני כיווניות', () => {
    expect(parseVoucherSubject('18')).toEqual({ kind: 'id', value: '18' })
    expect(parseVoucherSubject(' ‏000 000 018 ')).toEqual({ kind: 'id', value: '000000018' })
  })
  it('ת"ז עם ספרת ביקורת שגויה או טקסט רגיל: לא שובר', () => {
    expect(parseVoucherSubject('000000019')).toBeNull()
    expect(parseVoucherSubject('שאלה על החלוקה')).toBeNull()
    expect(parseVoucherSubject('ת"ז 000000018')).toBeNull()
    expect(parseVoucherSubject('')).toBeNull()
  })
  it('דרכון: אותיות וספרות, לפחות 5 ספרות', () => {
    expect(parseVoucherSubject('AB12345')).toEqual({ kind: 'passport', value: 'AB12345' })
    expect(parseVoucherSubject('AB123')).toBeNull()
  })
})

describe('handleHolidayVoucherMail', () => {
  it('נושא רגיל לא מטופל (יקבל את המענה הכללי)', async () => {
    expect(await mail('שלום')).toBe(false)
    expect(fx.sent).toHaveLength(0)
  })

  it('כתובת רשומה + ת"ז: השובר נשלח לשולח ומסומן כנשלח', async () => {
    expect(await mail('000000018')).toBe(true)
    expect(fx.sent).toHaveLength(1)
    expect(fx.sent[0].to).toBe('a@b.com')
    expect(fx.sent[0].attachments).toHaveLength(1)
    expect(fx.sent[0].html).toContain('ירושלים · מוקד א')
    expect(fx.updated).toEqual([{ table: 'distribution_recipients', patch: expect.objectContaining({ email_error: null }) }])
  })

  it('דרכון של בן הזוג גם עובד', async () => {
    expect(await mail('ab12345')).toBe(true)
    expect(fx.sent[0].attachments).toHaveLength(1)
  })

  it('כתובת אחרת מהרשומה: בלי שובר, הודעה כללית שלא חושפת דבר', async () => {
    expect(await mail('000000018', 'other@x.com')).toBe(true)
    expect(fx.sent[0].attachments).toBeUndefined()
    expect(fx.sent[0].html).toContain(VOUCHER_MAIL_TEXT.noMatch)
    // ת"ז שלא קיימת בכלל מקבלת בדיוק אותה הודעה.
    fx.sent = []
    expect(await mail('000000026')).toBe(true)
    expect(fx.sent[0].html).toContain(VOUCHER_MAIL_TEXT.noMatch)
  })

  it('אין מוקד / לא רשום / אין חלוקה: הסבר בלי שובר', async () => {
    fx.voucher = { ok: false, reason: 'no_center' }
    await mail('000000018')
    expect(fx.sent[0].html).toContain(VOUCHER_MAIL_TEXT.noCenter)
    fx.voucher = { ok: false, reason: 'not_registered' }
    await mail('000000018')
    expect(fx.sent[1].html).toContain(VOUCHER_MAIL_TEXT.notRegistered)
    fx.dist = null
    await mail('000000018')
    expect(fx.sent[2].html).toContain(VOUCHER_MAIL_TEXT.noDistribution)
  })

  it('מצב בדיקה: השובר יוצא לכתובת הבדיקה ולא מסומן', async () => {
    fx.dist = { id: 'd1', test_mode: true, test_email: 't@test.com' }
    await mail('000000018')
    expect(fx.sent[0].to).toBe('t@test.com')
    expect(fx.sent[0].subject).toContain('[בדיקה · כהן]')
    expect(fx.updated).toHaveLength(0)
  })

  it('אותו מייל פעמיים (retry): שובר אחד; כשל בשליחה משחרר את הנעילה', async () => {
    const send = () => handleHolidayVoucherMail(db(), { fromEmail: 'a@b.com', subject: '000000018', stableId: 'same' })
    fx.sendOk = false
    await send()
    fx.sendOk = true
    await send()
    await send()
    expect(fx.sent).toHaveLength(2)
  })
})
