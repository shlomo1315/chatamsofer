import { describe, it, expect } from 'vitest'
import { callAddress, callRows, phonesOf } from './outgoingLog'
import { mailResult, mergeMessages } from './familyMessages'

describe('רישום שיחות', () => {
  it('מספר מנורמל לצורה מקומית', () => {
    expect(callAddress('+972-50-123-4567')).toBe('0501234567')
    expect(callAddress('050 1234567')).toBe('0501234567')
    expect(callAddress('')).toBe('')
  })
  it('שורה לכל מספר, בלי כפילויות', () => {
    const r = callRows({ phones: ['0501234567', '972501234567', '0527654321'], kind: 'ring', body: 'צינתוק', ok: true, source: 'main' })
    expect(r.map(x => x.address)).toEqual(['0501234567', '0527654321'])
  })
  it('קוד אימות לעולם אינו נשמר', () => {
    expect(callRows({ phones: ['0501234567'], kind: 'code', body: 'הקוד 1234', ok: true })[0].body).toBeNull()
  })
  it('כשל נשמר עם הסיבה', () => {
    expect(callRows({ phones: ['0501234567'], kind: 'voice', ok: false, error: 'שגיאה -99' })[0]).toMatchObject({ ok: false, error: 'שגיאה -99' })
  })
  it('phones כמערך או כ-JSON, ורשימת תפוצה בלי מספרים', () => {
    expect(phonesOf('["0501234567"]')).toEqual(['0501234567'])
    expect(phonesOf(undefined)).toEqual([])
    expect(phonesOf('לא json')).toEqual([])
  })
})

describe('ההודעות למשפחה', () => {
  it('מצב המייל: חזרה גוברת, אחריה פתיחה ואז מסירה', () => {
    expect(mailResult(['delivered', 'opened', 'bounced'])).toBe('bounced')
    expect(mailResult(['delivered', 'opened'])).toBe('opened')
    expect(mailResult(['delivered'])).toBe('delivered')
    expect(mailResult([])).toBe('sent')
  })
  it('ממזג לפי זמן, החדש ראשון, ומסמן מתוזמן וכשל', () => {
    const m = mergeMessages({
      out: [
        { id: '1', channel: 'call', address: '0501234567', kind: 'ring', body: 'צינתוק חנוכה', ok: true, error: null, source: 'main', created_at: '2026-12-27T10:00:00Z' },
        { id: '2', channel: 'email', address: 'a@b.co', kind: 'email', body: 'נושא', ok: false, error: 'quota', source: 'igud', created_at: '2026-12-27T12:00:00Z' },
      ],
      sent: [
        { id: '3', to_email: 'a@b.co', subject: 'אישור', resend_id: 'r1', sent_at: '2026-12-27T11:00:00Z' },
        { id: '4', to_email: 'a@b.co', subject: 'עתידי', resend_id: 'r2', sent_at: '2026-12-27T09:00:00Z', scheduled_at: '2026-12-30T09:00:00Z' },
      ],
      events: [{ resend_id: 'r1', event_type: 'delivered' }], auto: [],
    }, Date.parse('2026-12-28T00:00:00Z'))
    expect(m.map(x => [x.id, x.result])).toEqual([['s-4', 'scheduled'], ['o-2', 'failed'], ['s-3', 'delivered'], ['o-1', 'sent']])
    expect(m[3].title).toBe('צינתוק')
  })
})
