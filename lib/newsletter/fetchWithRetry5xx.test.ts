import { describe, it, expect, vi } from 'vitest'
import { fetchJsonRetry, LOAD_FAILED_MESSAGE } from './fetchWithRetry5xx'

const res = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status })

describe('fetchJsonRetry', () => {
  it('מחזיר נתונים בהצלחה בניסיון ראשון', async () => {
    const f = vi.fn().mockResolvedValue(res(200, { a: 1 }))
    expect(await fetchJsonRetry('/x', 2, 0, f)).toEqual({ a: 1 })
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('מנסה שוב אחרי 500 ואחרי ניתוק, ומצליח', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(res(500))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(res(200, { ok: true }))
    expect(await fetchJsonRetry('/x', 2, 0, f)).toEqual({ ok: true })
    expect(f).toHaveBeenCalledTimes(3)
  })

  it('זורק הודעה בעברית אחרי שנגמרו הניסיונות', async () => {
    const f = vi.fn().mockResolvedValue(res(502))
    await expect(fetchJsonRetry('/x', 2, 0, f)).rejects.toThrow(LOAD_FAILED_MESSAGE)
    expect(f).toHaveBeenCalledTimes(3)
  })

  it('לא מנסה שוב על 404', async () => {
    const f = vi.fn().mockResolvedValue(res(404))
    await expect(fetchJsonRetry('/x', 2, 0, f)).rejects.toThrow(LOAD_FAILED_MESSAGE)
    expect(f).toHaveBeenCalledTimes(1)
  })
})
