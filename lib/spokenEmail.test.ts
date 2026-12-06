import { describe, expect, it } from 'vitest'
import { spokenEmailHint } from './spokenEmail'

describe('spokenEmailHint', () => {
  it('שלוש ספרות ראשונות ודומיין מוכר', () => {
    expect(spokenEmailHint('4363773@gmail.com')).toBe("4, 3, 6, ומסתיימת ב: שטרודל, ג'ימייל נקודה קום")
  })
  it('לעולם לא הכתובת המלאה', () => {
    const s = spokenEmailHint('abcdefg@gmail.com') ?? ''
    expect(s).not.toContain('דִי') // d — התו הרביעי
  })
  it('דומיין לא מוכר — חלקים עם "נקודה"', () => {
    expect(spokenEmailHint('x1@mail.example.org')).toBe('אֶקְס, 1, ומסתיימת ב: שטרודל, mail נקודה example נקודה org')
  })
  it('כתובת לא תקינה ⇒ null', () => {
    expect(spokenEmailHint('')).toBeNull()
    expect(spokenEmailHint('no-at-sign')).toBeNull()
    expect(spokenEmailHint('@gmail.com')).toBeNull()
  })
})
