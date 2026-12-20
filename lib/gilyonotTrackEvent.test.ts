import { describe, expect, it } from 'vitest'
import { gilyonEventParams } from './gilyonotTrackEvent'

const T = '11111111-2222-3333-4444-555555555555'
const GMAIL = 'Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)'

describe('gilyonEventParams', () => {
  it('ג׳ימייל (שרת התמונות של גוגל) = אדם, נספר', () => {
    const p = gilyonEventParams({ token: T, kind: 'open', ua: GMAIL, method: 'GET' })
    expect(p).toMatchObject({ p_token: T, p_kind: 'open', p_client: 'Gmail', p_machine: false, p_reason: null })
  })

  it('אפל (טעינה מראש, User-Agent ריק מפרטים) = מכונה', () => {
    expect(gilyonEventParams({ token: T, kind: 'open', ua: 'Mozilla/5.0' })).toMatchObject({ p_machine: true, p_reason: 'apple' })
  })

  it('סורק אבטחה לפי User-Agent, בלי User-Agent, או HEAD = מכונה', () => {
    expect(gilyonEventParams({ token: T, kind: 'click', ua: 'Barracuda Sentinel (EE)', link: 'https://x.co' })).toMatchObject({ p_machine: true, p_reason: 'scanner' })
    expect(gilyonEventParams({ token: T, kind: 'open', ua: null })).toMatchObject({ p_machine: true, p_reason: 'scanner' })
    expect(gilyonEventParams({ token: T, kind: 'download', ua: GMAIL, method: 'HEAD' })).toMatchObject({ p_machine: true, p_reason: 'scanner' })
  })

  it('"Mozilla/5.0" לבד בהקלקה הוא לא אפל (אפל רק טוענת תמונות)', () => {
    expect(gilyonEventParams({ token: T, kind: 'click', ua: 'Mozilla/5.0', link: 'https://x.co' })).toMatchObject({ p_machine: false })
  })

  it('הקישור והדפדפן עוברים למסד', () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
    expect(gilyonEventParams({ token: T, kind: 'click', ua, link: 'https://a.b/c' })).toMatchObject({ p_link: 'https://a.b/c', p_device: 'נייד', p_os: 'iOS', p_machine: false })
  })
})
