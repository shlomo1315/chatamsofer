import { createHash } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { MAX_LINK_TESTERS, addTester, isTesterLinkKey } from './testers'

/** app_settings מדומה. raceTo — ערך שמישהו אחר שומר בין הקריאה לשמירה הראשונה. */
function fake(value: unknown, raceTo?: unknown) {
  const s = { value: value === null ? null : JSON.stringify(value), writes: 0 }
  let race = raceTo
  const db = { from: () => ({
    select: () => ({ eq: () => ({ maybeSingle: async () => {
      const data = s.value === null ? null : { value: s.value }
      if (race !== undefined) { s.value = JSON.stringify(race); race = undefined }
      return { data, error: null }
    } }) }),
    insert: async (row: { value: string }) => {
      if (s.value !== null) return { error: { message: 'duplicate' } }
      s.value = row.value; s.writes++
      return { error: null }
    },
    update: (row: { value: string }) => ({ eq: () => ({ eq: (_c: string, old: string) => ({ select: async () => {
      if (old !== s.value) return { data: [], error: null }
      s.value = row.value; s.writes++
      return { data: [{ key: 'k' }], error: null }
    } }) }) }),
  }) } as unknown as SupabaseClient
  return { db, s, now: () => JSON.parse(s.value ?? 'null') }
}

describe('הוספת בודק בקישור', () => {
  it('מפתח: רק ההתאמה המדויקת', () => {
    const h = createHash('sha256').update('abc').digest('hex')
    expect(isTesterLinkKey('abc', h)).toBe(true)
    for (const bad of ['abd', '', null, undefined, h]) expect(isTesterLinkKey(bad, h)).toBe(false)
  })
  it('מוסיף ת"ז ולא נוגע בשאר', async () => {
    const f = fake({ open: false, testers: ['0501234567'] })
    expect(await addTester(f.db, '18')).toBe('added')
    expect(f.now()).toEqual({ open: false, testers: ['0501234567', '000000018'] })
    expect(await addTester(f.db, '000000018')).toBe('exists')
    expect(f.s.writes).toBe(1)
  })
  it('לא תקין / פתוח לציבור / רשימה מלאה → לא נשמר', async () => {
    const f = fake({ open: false, testers: [] }); expect(await addTester(f.db, '123456789')).toBe('invalid')
    const o = fake({ open: true, testers: [] }); expect(await addTester(o.db, '18')).toBe('open')
    const m = fake({ open: false, testers: Array.from({ length: MAX_LINK_TESTERS }, (_, i) => `05000000${10 + i}`) }); expect(await addTester(m.db, '000000026')).toBe('full')
    expect(f.s.writes + o.s.writes + m.s.writes).toBe(0)
  })
  it('עוד אין שורת הגדרות → נוצרת, סגורה לציבור', async () => {
    const f = fake(null)
    expect(await addTester(f.db, '18')).toBe('added')
    expect(f.now()).toEqual({ open: false, testers: ['000000018'] })
    const raced = fake(null, { open: true, testers: [] })
    expect(await addTester(raced.db, '18')).toBe('open')
  })
  it('🔴 נפתח לציבור באותו רגע → הפתיחה לא נדרסת', async () => {
    const f = fake({ open: false, testers: [] }, { open: true, testers: [] })
    expect(await addTester(f.db, '18')).toBe('open')
    expect(f.now().open).toBe(true)
  })
})
