import { describe, it, expect, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { holidayVoucherState } from '@/lib/holidayVoucherState'
import { markVoucherReleased, markVoucherPrinted } from '@/lib/holidayVoucherRelease'
import { splitHours } from '@/lib/holidayHoursDisplay'

// מצבי חלונית השובר באזור האישי: לא רשומה / בלי מוקד / לפני שליחה / אחרי שליחה / אחרי הדפסה.
const settings = new Map<string, string>()
let recipient: unknown = null

const db = {
  from: (table: string) => ({
    insert: async (row: { key: string; value: string }) => {
      if (settings.has(row.key)) return { error: { code: '23505' } }
      settings.set(row.key, row.value); return { error: null }
    },
    select: () => {
      // מסנן הבא אחרי eq אחרון קובע: ב-app_settings זה המפתח.
      const make = (key?: string): { eq: (c: string, v: string) => unknown; maybeSingle: () => Promise<{ data: unknown }> } => ({
        eq: (c: string, v: string) => make(c === 'key' ? v : key),
        maybeSingle: async () => {
          if (table === 'app_settings') return { data: key && settings.has(key) ? { value: settings.get(key) } : null }
          if (table === 'distributions') return { data: { name: 'חנוכה', year: 'תשפ״ז' } }
          return { data: recipient }
        },
      })
      return make()
    },
  }),
} as unknown as SupabaseClient

const center = { city: 'ירושלים', name: 'ירושלים', address: 'רחוב א׳ 1', hours: "א׳–ה׳ 10:00–14:00" }
const ben = { family_name: 'כהן', full_name: 'אברהם', email: 'a@test.co' }

beforeEach(() => { settings.clear(); recipient = { center, beneficiary: ben } })

describe('מצב השובר באזור האישי', () => {
  it('לא רשומה לחלוקה → none, בלי נתונים', async () => {
    recipient = null
    const s = await holidayVoucherState(db, 'd1', 'b1')
    expect(s.state).toBe('none')
    expect(s.center).toBeNull()
  })

  it('רשומה בלי מוקד → no_center', async () => {
    recipient = { center: null, beneficiary: ben }
    expect((await holidayVoucherState(db, 'd1', 'b1')).state).toBe('no_center')
  })

  it('בחרה מוקד, לפני שליחה לכולם → pending (המוקד כן מוצג, לא נחשף שובר)', async () => {
    const s = await holidayVoucherState(db, 'd1', 'b1')
    expect(s.state).toBe('pending')
    expect(s.center?.label).toBeTruthy()
  })

  it('אחרי שליחה לכולם → released ולא הודפס', async () => {
    await markVoucherReleased(db, 'd1')
    const s = await holidayVoucherState(db, 'd1', 'b1')
    expect(s).toMatchObject({ state: 'released', printed: false, email: 'a@test.co' })
    expect(s.distributionName).toContain('חנוכה')
  })

  it('אחרי הדפסה → released ו-printed', async () => {
    await markVoucherReleased(db, 'd1')
    await markVoucherPrinted(db, 'd1', 'b1')
    expect((await holidayVoucherState(db, 'd1', 'b1')).printed).toBe(true)
  })

  it('הדפסה של משפחה אחת לא משפיעה על אחרת', async () => {
    await markVoucherReleased(db, 'd1')
    await markVoucherPrinted(db, 'd1', 'b1')
    expect((await holidayVoucherState(db, 'd1', 'b2')).printed).toBe(false)
  })

  it('שחרור של חלוקה אחרת לא משחרר את הנוכחית', async () => {
    await markVoucherReleased(db, 'other')
    expect((await holidayVoucherState(db, 'd1', 'b1')).state).toBe('pending')
  })
})

describe('תצוגת שעות בעברית', () => {
  it('טווח שעות נחתך לקטע LTR נפרד (לא "14:00–10:00")', () => {
    const parts = splitHours("א׳–ה׳ 10:00–14:00")
    const ltr = parts.filter(p => p.ltr)
    expect(ltr).toHaveLength(1)
    expect(ltr[0].text).toBe('10:00–14:00')
    expect(parts.map(p => p.text).join('')).toBe("א׳–ה׳ 10:00–14:00")
  })

  it('כמה טווחים וטקסט בלי שעות', () => {
    expect(splitHours('10:00-12:00 ו-16:00-18:00').filter(p => p.ltr)).toHaveLength(2)
    expect(splitHours('בתיאום').some(p => p.ltr)).toBe(false)
  })
})
