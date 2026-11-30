import { describe, expect, it } from 'vitest'
import { isSkipLogin, portalLoginHref, sanitizePortalNext, skipLoginHref } from './portalNext'

describe('sanitizePortalNext', () => {
  it('מאשר רק את טפסי הסיוע', () => {
    expect(sanitizePortalNext('/medical')).toBe('/medical')
    expect(sanitizePortalNext('/aid/widows')).toBe('/aid/widows')
  })

  it('דוחה כל נתיב אחר או כתובת חיצונית', () => {
    for (const bad of [null, undefined, '', '/', '/admin', '/medical/new', '/medical?x=1', '//evil.com', 'https://evil.com/medical', '/aid/widows/../admin']) {
      expect(sanitizePortalNext(bad)).toBeNull()
    }
  })
})

describe('קישורים', () => {
  it('כניסה ראשית עם חזרה לטופס', () => {
    expect(portalLoginHref('/medical')).toBe('/?next=%2Fmedical')
    expect(sanitizePortalNext(new URLSearchParams(portalLoginHref('/aid/widows').slice(2)).get('next'))).toBe('/aid/widows')
  })

  it('דילוג על הכניסה חוזר ישר לטופס', () => {
    expect(skipLoginHref('/aid/widows')).toBe('/aid/widows?gate=form')
    expect(isSkipLogin(new URLSearchParams(skipLoginHref('/medical').split('?')[1]).get('gate') ?? undefined)).toBe(true)
    expect(isSkipLogin(undefined)).toBe(false)
    expect(isSkipLogin(['form'])).toBe(false)
  })
})
