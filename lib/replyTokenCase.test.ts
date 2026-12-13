import { describe, it, expect } from 'vitest'
import { newReplyToken, resolveReplyToken } from './publicToken'

// 13.12.2026: Google הקטין את help+alGZmBNhdbCQr@ ל-help+algzmbnhdbcqr@ — התשובה אבדה.

type Row = { token: string; kind: string; entity_id: string; entity_table: string; expires_at: string }

function fakeDb(rows: Row[]) {
  return {
    from() {
      const filters: Array<(r: Row) => boolean> = []
      const q = {
        select() { return q },
        eq(col: keyof Row, v: string) { filters.push(r => r[col] === v); return q },
        ilike(col: keyof Row, pat: string) {
          const lit = pat.replace(/\\([\\%_])/g, '$1')
          filters.push(r => r[col].toLowerCase() === lit.toLowerCase())
          return q
        },
        limit(n: number) {
          return Promise.resolve({ data: rows.filter(r => filters.every(f => f(r))).slice(0, n) })
        },
      }
      return q
    },
  } as never
}

const future = new Date(Date.now() + 86400000).toISOString()

describe('מזהי מענה ואותיות קטנות', () => {
  it('מזהה חדש — אותיות קטנות וספרות בלבד, 16 תווים', () => {
    for (let i = 0; i < 200; i++) {
      const t = newReplyToken()
      expect(t).toMatch(/^[a-z0-9]{16}$/)
    }
  })

  it('מזהה ישן עם אותיות גדולות נמצא גם כשהגיע באותיות קטנות', async () => {
    const db = fakeDb([{ token: 'lGZmBNhdbCQr', kind: 'a', entity_id: '1005', entity_table: 'financial_aid_requests', expires_at: future }])
    expect(await resolveReplyToken(db, 'lgzmbnhdbcqr', 'a')).toEqual({ entityId: '1005', entityTable: 'financial_aid_requests' })
    expect(await resolveReplyToken(db, 'lGZmBNhdbCQr', 'a')).toEqual({ entityId: '1005', entityTable: 'financial_aid_requests' })
  })

  it('סוג אחר או פג תוקף — לא נמצא', async () => {
    const db = fakeDb([
      { token: 'abcDEF12345x', kind: 'l', entity_id: '1', entity_table: 'loans', expires_at: future },
      { token: 'oldTOKEN1234', kind: 'a', entity_id: '2', entity_table: 'financial_aid_requests', expires_at: '2020-01-01T00:00:00Z' },
    ])
    expect(await resolveReplyToken(db, 'abcdef12345x', 'a')).toBeNull()
    expect(await resolveReplyToken(db, 'oldtoken1234', 'a')).toBeNull()
  })

  it('שתי התאמות אחרי הקטנה — לא מנחשים', async () => {
    const db = fakeDb([
      { token: 'AbCdEfGh1234', kind: 'a', entity_id: '1', entity_table: 'financial_aid_requests', expires_at: future },
      { token: 'aBcDeFgH1234', kind: 'a', entity_id: '2', entity_table: 'financial_aid_requests', expires_at: future },
    ])
    expect(await resolveReplyToken(db, 'abcdefgh1234', 'a')).toBeNull()
  })

  it('קו תחתון הוא תו מילולי ולא תו כללי', async () => {
    const db = fakeDb([{ token: 'abcdefgh1234', kind: 'a', entity_id: '1', entity_table: 'financial_aid_requests', expires_at: future }])
    expect(await resolveReplyToken(db, 'abcdefgh123_', 'a')).toBeNull()
  })
})
