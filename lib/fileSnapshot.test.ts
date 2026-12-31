import { describe, expect, it, vi } from 'vitest'
import { explainSendFailure, reportSendFailure, sendFailedMessage, siteReachable, snapshotFile } from './fileSnapshot'

describe('snapshotFile', () => {
  it('מחזיר עותק עצמאי עם אותו שם, סוג ותוכן', async () => {
    const src = new File(['%PDF-1.7 abc'], 'ספח.pdf', { type: 'application/pdf', lastModified: 5 })
    const copy = await snapshotFile(src)
    expect(copy).not.toBe(src)
    expect([copy!.name, copy!.type, copy!.lastModified, await copy!.text()]).toEqual(['ספח.pdf', 'application/pdf', 5, '%PDF-1.7 abc'])
  })
  it('קובץ שנמחק או הועבר, וקובץ ריק: null ולא קריסה', async () => {
    const gone = new File(['x'], 'a.pdf')
    gone.arrayBuffer = () => Promise.reject(new DOMException('gone', 'NotFoundError'))
    expect(await snapshotFile(gone)).toBeNull()
    expect(await snapshotFile(new File([], 'b.pdf'))).toBeNull()
  })
})

describe('כישלון שליחה', () => {
  it('מבחין בין אתר זמין לבין אין אינטרנט', async () => {
    expect(await siteReachable(vi.fn(async () => new Response('ok')) as unknown as typeof fetch)).toBe(true)
    expect(await siteReachable(vi.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch)).toBe(false)
    expect(sendFailedMessage(true)).not.toBe(sendFailedMessage(false))
  })
  it('הדיווח כולל סיבה, כמות וגודל בלבד', () => {
    const f = vi.fn(async () => new Response('{}'))
    reportSendFailure('aid', new TypeError('Failed to fetch'), true, [1024, 2048], f as unknown as typeof fetch)
    const body = JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)
    expect(body).toEqual({ message: 'send-failed aid · TypeError: Failed to fetch · reachable=true files=2 kb=3', url: 'aid' })
  })
})

describe('explainSendFailure', () => {
  it('רושם את הכישלון ומחזיר הודעה לפי זמינות האתר', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => { calls.push(`${u} ${i?.body ?? ''}`); return new Response('{}') }))
    const msg = await explainSendFailure('birth', new TypeError('Failed to fetch'), [new File(['abc'], 'x.pdf'), null, undefined])
    vi.unstubAllGlobals()
    expect(msg).toBe(sendFailedMessage(true))
    expect(calls[1]).toContain('/api/client-error')
    expect(calls[1]).toContain('send-failed birth')
    expect(calls[1]).toContain('files=1')
    expect(calls[1]).not.toContain('x.pdf')
  })
})
