import { beforeEach, describe, expect, it, vi } from 'vitest'

// 🔴 23.12 (דויטש 032197733): הדור אושר, והכרטסת המשיכה להציג "נדחה" — נתיבי ה-API
// והדפים נארזים בנפרד, וכל אחד החזיק עותק משלו של מטמון העץ.
const load = async () => { vi.resetModules(); return import('./lineageSync') }
const rows = (status: string) => [{ id: 'a', status }] as never

beforeEach(async () => { (await load()).invalidateLineageCache() })

describe('מטמון העץ — משותף לשני העותקים של המודול', () => {
  it('פסילה מנתיב ה-API מגיעה לכרטסת', async () => {
    const page = await load(), api = await load()
    expect(page).not.toBe(api)
    await page.getCachedLineageTree(async () => rows('rejected'))
    api.invalidateLineageCache()
    expect(await page.getCachedLineageTree(async () => rows('verified'))).toEqual(rows('verified'))
  })

  it('טעינה שהתחילה לפני השינוי לא נשמרת ולא מוגשת אחריו', async () => {
    const m = await load()
    let done: (r: never) => void = () => {}
    const old = m.getCachedLineageTree(() => new Promise(r => { done = r }))
    m.invalidateLineageCache()
    expect(await m.getCachedLineageTree(async () => rows('verified'))).toEqual(rows('verified'))
    done(rows('rejected')); await old
    expect(await m.getCachedLineageTree(async () => rows('x'))).toEqual(rows('verified'))
  })

  it('רישום ציבורי: העותק הקיים מוגש מיד ומתרענן ברקע', async () => {
    const m = await load()
    await m.getCachedLineageTree(async () => rows('old'))
    m.touchLineageCache()
    expect(await m.getCachedLineageTree(async () => rows('new'))).toEqual(rows('old'))
    await new Promise(r => setTimeout(r, 0))
    expect(await m.getCachedLineageTree(async () => rows('x'))).toEqual(rows('new'))
  })
})
