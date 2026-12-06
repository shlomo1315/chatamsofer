import { describe, it, expect } from 'vitest'
import { cardNumberForms, parseRetiredList, isRetiredHolidayCard, RETIRED_CARD_ERROR } from './holidayRetiredCards'

describe('cardNumberForms', () => {
  it('ספרות + קבוצות של 4 עם רווח (כך נשמרים כרטיסים מנדרים)', () => {
    expect(cardNumberForms('7014 5530 1724 8423')).toEqual(['7014553017248423', '7014 5530 1724 8423'])
    expect(cardNumberForms('7014553017248423')).toEqual(['7014553017248423', '7014 5530 1724 8423'])
  })
  it('ריק ⇒ אין צורות', () => { expect(cardNumberForms('')).toEqual([]) })
})

describe('parseRetiredList', () => {
  it('מערך או { cards }', () => {
    expect([...parseRetiredList('["7014 5530 1724 8423"]')]).toEqual(['7014553017248423'])
    expect([...parseRetiredList(JSON.stringify({ cards: ['7014553015789835'] }))]).toEqual(['7014553015789835'])
  })
  it('ערך פגום ⇒ רשימה ריקה ולא קריסה', () => {
    expect(parseRetiredList('{oops').size).toBe(0)
    expect(parseRetiredList(null).size).toBe(0)
  })
})

// מסד מזויף: distribution_recipients מחזיר hits, app_settings מחזיר list
function fakeDb(opts: { hits?: { distribution_id: string; card_number: string }[]; list?: string; fail?: boolean }) {
  return {
    from(table: string) {
      const q: Record<string, unknown> = {}
      const chain = {
        select: () => chain,
        in: (_c: string, v: string[]) => { q.in = v; return chain },
        neq: (_c: string, v: string) => { q.neq = v; return chain },
        eq: () => chain,
        limit: async () => {
          if (opts.fail) return { data: null, error: { message: 'boom' } }
          const rows = (opts.hits ?? []).filter(h => (q.in as string[]).includes(h.card_number) && h.distribution_id !== q.neq)
          return { data: rows.map(() => ({ id: 'x' })), error: null }
        },
        maybeSingle: async () => ({ data: table === 'app_settings' && opts.list ? { value: opts.list } : null }),
      }
      return chain
    },
  } as never
}

describe('isRetiredHolidayCard', () => {
  it('כרטיס שהופיע בחלוקה אחרת (נשמר עם רווחים) — חסום', async () => {
    const db = fakeDb({ hits: [{ distribution_id: 'tishrei', card_number: '7014 5530 1724 8423' }] })
    expect(await isRetiredHolidayCard(db, '7014553017248423', 'chanukah')).toBe(true)
  })
  it('אותו כרטיס באותה חלוקה — לא חסום', async () => {
    const db = fakeDb({ hits: [{ distribution_id: 'chanukah', card_number: '7014553017248423' }] })
    expect(await isRetiredHolidayCard(db, '7014553017248423', 'chanukah')).toBe(false)
  })
  it('כשל במסד — לא חוסם כרטיס תקין', async () => {
    expect(await isRetiredHolidayCard(fakeDb({ fail: true }), '7014553099999999', 'chanukah')).toBe(false)
  })
  it('הודעה ברורה למשפחה', () => { expect(RETIRED_CARD_ERROR).toContain('חלוקה קודמת') })
})
