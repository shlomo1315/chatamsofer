import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { xmlTag, interpretStatus, myfaxSend, myfaxStatus, myfaxConfigured } from './myfax'

// MyFax: פענוח XML, קודי מצב, ושהקובץ נשלח בגוף הבקשה (base64) ולא כנתיב.
const xml = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><RESPONSE>${inner}</RESPONSE>`

describe('MyFax', () => {
  const fetchMock = vi.fn()
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockReset()
    process.env.MYFAX_EMAIL = 'office@test'
    process.env.MYFAX_PASSWORD = 'secret'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.MYFAX_EMAIL
    delete process.env.MYFAX_PASSWORD
  })

  it('xmlTag סובל רווחים בתגית הסוגרת (כמו בתיעוד)', () => {
    expect(xmlTag('<FAX_CODE> abc </ FAX_CODE >', 'FAX_CODE')).toBe('abc')
    expect(xmlTag('<X>1</X>', 'FAX_CODE')).toBeNull()
  })

  it('קודי מצב: 9/10 נשלח, לא סופי = בתהליך, סופי אחר = כשל עם סיבה', () => {
    expect(interpretStatus(9, true)).toEqual({ state: 'sent' })
    expect(interpretStatus(10, false)).toEqual({ state: 'sent' })
    expect(interpretStatus(3, false)).toEqual({ state: 'in_progress' })
    expect(interpretStatus(6, true)).toEqual({ state: 'failed', error: 'מספר פקס שגוי' })
  })

  it('בלי פרטי חשבון — לא מוגדר ולא פונה לספק', async () => {
    delete process.env.MYFAX_PASSWORD
    expect(myfaxConfigured()).toBe(false)
    expect((await myfaxSend({ to: '036123456', pdfBase64: 'AQI=', fileName: 'v.pdf' })).ok).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('שליחה: base64 בגוף, בלי אישור במייל, מחזירה FAX_CODE', async () => {
    fetchMock.mockResolvedValue(new Response(xml('<RESPONSE_CODE>0</RESPONSE_CODE><FAX_CODE>F77</FAX_CODE>')))
    const r = await myfaxSend({ to: '036123456', pdfBase64: 'AQI=', fileName: 'voucher.pdf' })
    expect(r).toEqual({ ok: true, faxCode: 'F77' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://www.myfax.co.il/action/faxUpload.do')
    const body = new URLSearchParams(String(init.body))
    expect(body.get('fileContentBase64')).toBe('AQI=')
    expect(body.get('faxNumber')).toBe('036123456')
    expect(body.get('forceConfirmSend')).toBe('false')
    expect(body.has('fileURL')).toBe(false)
  })

  it('RESPONSE_CODE שלילי = כשל עם הטקסט, בלי לחשוף סיסמה', async () => {
    fetchMock.mockResolvedValue(new Response(xml('<RESPONSE_CODE>-3</RESPONSE_CODE><RESPONSE_TEXT>no credit</RESPONSE_TEXT>')))
    const r = await myfaxSend({ to: '036123456', pdfBase64: 'AQI=', fileName: 'voucher.pdf' })
    expect(r).toEqual({ ok: false, error: 'MyFax: no credit' })
    expect(JSON.stringify(r)).not.toContain('secret')
  })

  it('בדיקת מצב: FINAL_STATUS true + 7 = כשל', async () => {
    fetchMock.mockResolvedValue(new Response(xml('<RESPONSE_CODE>0</RESPONSE_CODE><FAX_STATUS>7</FAX_STATUS><FINAL_STATUS>true</FINAL_STATUS>')))
    const r = await myfaxStatus('F77')
    expect(r).toMatchObject({ ok: true, result: { state: 'failed' } })
  })
})
