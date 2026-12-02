import { describe, it, expect } from 'vitest'
import { auditKvitelMails, needsFullFetch, recipientsFromReceivingGet } from './kvitelResendAudit'

describe('שליפת הנמען המקורי מ-receiving.get', () => {
  it('לוקח את to ואת for<...> מ-Received', () => {
    const got = { data: { to: ['copy@in.chasamsofer.info'], headers: { to: 'k@chasamsofer.info', received: ['by x with SMTP id 1 for <k@chasamsofer.info>; Mon'] } } }
    expect(recipientsFromReceivingGet(got)).toEqual(['k@chasamsofer.info', 'copy@in.chasamsofer.info'])
  })
  it('בלי headers מחזיר רק את to', () => {
    expect(recipientsFromReceivingGet({ to: ['copy@in.chasamsofer.info'] })).toEqual(['copy@in.chasamsofer.info'])
  })
  it('שולפים רק copy@ שלא נשמר או נשמר בלי מחלקה', () => {
    const it = { id: '1', received_for: undefined, to: ['copy@in.chasamsofer.info'] }
    expect(needsFullFetch(it, undefined)).toBe(true)
    expect(needsFullFetch(it, { message_id: 'm', department: 'main', to_email: null })).toBe(true)
    expect(needsFullFetch(it, { message_id: 'm', department: 'aid', to_email: null })).toBe(false)
    expect(needsFullFetch({ id: '2', to: ['k@chasamsofer.info'] }, undefined)).toBe(false)
  })
})

describe('אודיט מיילי k@ מול Resend', () => {
  const item = (id: string, received_for: string[], subject = 'שמות') => ({ id, message_id: `<${id}>`, received_for, subject })

  it('מסווג: נקלט, לא נשמר, נשמר בלי בקשה, וכתובת copy@ בלבד', () => {
    const items = [
      item('1', ['k@chasamsofer.info']),
      item('2', ['k@chasamsofer.info']),
      item('3', ['k+yeda@chasamsofer.info']),
      item('4', ['copy@in.chasamsofer.info']),
      item('5', ['office@chasamsofer.info']),
    ]
    const stored = [
      { message_id: '<1>', department: 'kvitel', to_email: 'k@chasamsofer.info' },
      { message_id: '<3>', department: 'kvitel', to_email: 'k@chasamsofer.info' },
      { message_id: '<4>', department: 'main', to_email: 'copy@in.chasamsofer.info' },
    ]
    const r = auditKvitelMails(items, stored, ['<1>'])
    expect(r).toMatchObject({ total: 4, ok: 1, missing: 3, copyOnly: 1 })
    expect(r.byReason).toEqual({ ok: 1, 'not-stored': 1, 'stored-no-request': 2 })
    expect(r.rows.map(x => x.id)).toEqual(['2', '3', '4'])
    expect(r.rows.find(x => x.id === '4')?.viaCopyOnly).toBe(true)
  })

  it('copy@ שנשמר במחלקה אחרת לא נספר כ-k@', () => {
    const r = auditKvitelMails([item('9', ['copy@in.chasamsofer.info'])], [{ message_id: '<9>', department: 'aid', to_email: 'x' }], [])
    expect(r.total).toBe(0)
  })
})
