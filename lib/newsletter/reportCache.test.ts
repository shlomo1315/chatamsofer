import { describe, it, expect, vi } from 'vitest'
import { createReportCache } from './reportCache'

describe('createReportCache', () => {
  it('טעינות סמוכות חולקות שליפה אחת', async () => {
    let t = 0
    const get = createReportCache<number>(20_000, 600_000, () => t)
    const load = vi.fn().mockResolvedValue(7)
    const [a, b] = await Promise.all([get('k', load), get('k', load)])
    t = 5_000
    await get('k', load)
    expect(a.value).toBe(7); expect(b.value).toBe(7)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('אחרי תפוגה טוען מחדש', async () => {
    let t = 0
    const get = createReportCache<number>(20_000, 600_000, () => t)
    const load = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2)
    await get('k', load)
    t = 21_000
    expect((await get('k', load)).value).toBe(2)
  })

  it('בכישלון מחזיר את הדוח האחרון שהצליח, מסומן כישן', async () => {
    let t = 0
    const get = createReportCache<number>(20_000, 600_000, () => t)
    await get('k', vi.fn().mockResolvedValue(1))
    t = 30_000
    const r = await get('k', vi.fn().mockRejectedValue(new Error('502')))
    expect(r).toEqual({ value: 1, stale: true })
  })

  it('בלי דוח קודם או אחרי זמן רב, הכישלון עובר הלאה', async () => {
    let t = 0
    const get = createReportCache<number>(20_000, 600_000, () => t)
    await expect(get('x', vi.fn().mockRejectedValue(new Error('502')))).rejects.toThrow('502')
    await get('k', vi.fn().mockResolvedValue(1))
    t = 700_000
    await expect(get('k', vi.fn().mockRejectedValue(new Error('502')))).rejects.toThrow('502')
  })
})
