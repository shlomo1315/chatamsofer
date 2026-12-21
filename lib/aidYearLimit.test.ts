import { describe, it, expect } from 'vitest'
import { yearBlock, yearBlockMessage, nextAllowedDate, findAidYearBlock } from './aidYearLimit'

const now = new Date('2026-12-13T12:00:00Z')

describe('בקשת סיוע אחת בשנה', () => {
  it('בקשה לפני חודש — חסום, ואפשר שוב שנה אחריה', () => {
    const b = yearBlock('2026-11-13T10:00:00Z', 1005, now)
    expect(b).not.toBeNull()
    expect(b!.next.slice(0, 10)).toBe('2027-11-13')
    expect(yearBlockMessage(b!)).toContain('13/11/2027')
    expect(b!.requestNo).toBe(1005)
  })

  it('בקשה לפני יותר משנה — מותר', () => {
    expect(yearBlock('2025-12-12T10:00:00Z', null, now)).toBeNull()
  })

  it('בדיוק שנה — מותר', () => {
    expect(yearBlock('2025-12-13T12:00:00Z', null, now)).toBeNull()
  })

  it('תאריך חסר או פגום — לא חוסם', () => {
    expect(yearBlock(null, null, now)).toBeNull()
    expect(yearBlock('לא תאריך', null, now)).toBeNull()
  })

  it('29 בפברואר ⇒ 1 במרץ בשנה הבאה', () => {
    expect(nextAllowedDate('2028-02-29T12:00:00Z').toISOString().slice(0, 10)).toBe('2029-03-01')
  })

  const fakeDb = (rows: unknown[], calls: Record<string, unknown> = {}) => ({
    from(t: string) {
      calls.table = t
      const q = {
        select() { return q },
        in(c: string, v: string[]) { calls.in = [c, v]; return q },
        order() { return q },
        limit() { return Promise.resolve({ data: rows, error: null }) },
      }
      return q
    },
  }) as never

  it('שאילתה: לפי מספר הזהות, בקשה שהוכרעה לפני פחות משנה ⇒ חסימת שנה', async () => {
    const calls: Record<string, unknown> = {}
    const b = await findAidYearBlock(fakeDb([{ created_at: '2026-06-01T08:00:00Z', request_no: 900, status: 'approved' }], calls), '012345482', now)
    expect(calls.table).toBe('financial_aid_requests')
    expect(calls.in).toEqual(['applicant_id_number', ['012345482', '12345482']])
    expect(b?.kind).toBe('year')
    expect(b?.requestNo).toBe(900)
    expect(yearBlockMessage(b!)).toContain('אין אפשרות להגיש בקשה נוספת בתוך שנה מהבקשה הקודמת')
  })

  it('בקשה פעילה חוסמת גם אחרי יותר משנה', async () => {
    const b = await findAidYearBlock(fakeDb([
      { created_at: '2026-12-01T08:00:00Z', request_no: 1001, status: 'rejected' },
      { created_at: '2024-01-01T08:00:00Z', request_no: 400, status: 'awaiting_decision' },
    ]), '012345482', now)
    expect(b?.kind).toBe('active')
    expect(b?.requestNo).toBe(400)
    expect(yearBlockMessage(b!)).toContain('כבר קיימת בקשה פעילה במערכת')
  })

  it('בקשה שנדחתה לפני יותר משנה — לא חוסם', async () => {
    expect(await findAidYearBlock(fakeDb([{ created_at: '2025-01-01T08:00:00Z', request_no: 1, status: 'rejected' }]), '012345482', now)).toBeNull()
  })

  it('מספר קצר מדי — לא נבדק', async () => {
    expect(await findAidYearBlock({} as never, '12', now)).toBeNull()
  })
})
