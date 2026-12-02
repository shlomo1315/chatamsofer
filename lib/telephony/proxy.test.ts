import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const undiciFetch = vi.fn()
const proxyCtor = vi.fn()
vi.mock('undici', () => ({
  ProxyAgent: class { constructor(url: string) { proxyCtor(url) } },
  fetch: (...a: unknown[]) => undiciFetch(...a),
}))

import { placeCodeCall } from './client'

const globalFetch = vi.fn()
beforeEach(() => {
  vi.stubGlobal('fetch', globalFetch)
  process.env.TECHNOLINE_MAIN_API_KEY = 'k-main'
  process.env.TECHNOLINE_OUTBOUND_ENABLED = 'true'
})
afterEach(() => {
  vi.unstubAllGlobals()
  undiciFetch.mockReset(); globalFetch.mockReset(); proxyCtor.mockReset()
  for (const k of ['TECHNOLINE_MAIN_API_KEY', 'TECHNOLINE_OUTBOUND_ENABLED', 'TECHNOLINE_PROXY_URL']) delete process.env[k]
})

describe('שיחת קוד דרך פרוקסי עם IP קבוע', () => {
  it('בלי TECHNOLINE_PROXY_URL: fetch רגיל', async () => {
    globalFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ status: 'OK' }) })
    expect((await placeCodeCall('main', '0531234195', '123456')).ok).toBe(true)
    expect(undiciFetch).not.toHaveBeenCalled()
  })

  it('עם TECHNOLINE_PROXY_URL: הקריאה יוצאת דרך הפרוקסי', async () => {
    process.env.TECHNOLINE_PROXY_URL = 'http://u:p@1.2.3.4:3128'
    undiciFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ status: 'OK' }) })
    expect((await placeCodeCall('main', '0531234195', '123456')).ok).toBe(true)
    expect(globalFetch).not.toHaveBeenCalled()
    expect(proxyCtor).toHaveBeenCalledWith('http://u:p@1.2.3.4:3128')
    expect(undiciFetch.mock.calls[0][1].dispatcher).toBeDefined()
  })

  it('IP לא מאושר (-99): כשל עם הקוד, בלי לחשוף מפתח', async () => {
    globalFetch.mockResolvedValueOnce({ status: 200, json: async () => ({ status: 'ERROR', errorCode: -99, messige: 'IP not allowed' }) })
    const r = await placeCodeCall('main', '0531234195', '123456')
    expect(r.ok).toBe(false)
    expect(r.error).toContain('-99')
    expect(r.error).not.toContain('k-main')
  })
})
