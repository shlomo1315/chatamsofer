import { describe, expect, it } from 'vitest'
import { imageHtml, isBlankHtml, isNewIssue, pickDefaultTemplate, templateBodyForIssue } from './gilyonotDefaultTemplate'

describe('גיליון חדש', () => {
  it('בלי גוף ובלי פתיח נחשב חדש', () => {
    expect(isNewIssue({ body_html: null, intro: null })).toBe(true)
    expect(isNewIssue({ body_html: '  ', intro: '' })).toBe(true)
  })
  it('גיליון עם גוף שמור לא נחשב חדש ולא נדרס', () => {
    expect(isNewIssue({ body_html: '<p>שלום</p>' })).toBe(false)
  })
  it('פתיח מהטופס (למשל פסקת ההיכלות) לא מונע טעינת תבנית', () => {
    expect(isNewIssue({ intro: 'לטובת חובבי תורת משה צירפנו שוב את קובץ החודשי היכלות לחודש כסלו.' })).toBe(true)
  })
  it('התבנית נטענת בלי פסקת ההיכלות האוטומטית, ופתיח שנכתב ביד נשמר בראש', () => {
    const tpl = '<p>שלום רב</p>'
    expect(templateBodyForIssue(tpl, 'ראו זה חדש! מצורף הקובץ החדש "היכלות" לחודש טבת.')).toBe(tpl)
    expect(templateBodyForIssue(tpl, 'פתיח <מיוחד>\n\nלטובת חובבי תורת משה צירפנו שוב את קובץ החודשי היכלות לחודש כסלו.'))
      .toBe('<p>פתיח &lt;מיוחד&gt;</p><p>שלום רב</p>')
    expect(templateBodyForIssue(tpl, null)).toBe(tpl)
  })
})

describe('בחירת תבנית ברירת מחדל', () => {
  it('בוחר את התבנית של גיליון החתם סופר', () => {
    const list = [{ name: 'אחרת' }, { name: 'תבנית גיליון החתם סופר' }]
    expect(pickDefaultTemplate(list)).toBe(list[1])
  })
  it('בלי התאמה בשם לא טוען כלום', () => {
    expect(pickDefaultTemplate([{ name: 'אחרת' }])).toBeNull()
    expect(pickDefaultTemplate([])).toBeNull()
  })
})

describe('עורך ריק', () => {
  it('פסקה ריקה נחשבת ריקה, תמונה לא', () => {
    expect(isBlankHtml('<p><br></p>')).toBe(true)
    expect(isBlankHtml('<p>טקסט</p>')).toBe(false)
    expect(isBlankHtml(imageHtml('https://x.co/a.png'))).toBe(false)
  })
})

describe('תמונה', () => {
  it('כתובת מלאה ורוחב מוגבל, עם בריחה', () => {
    const h = imageHtml('https://x.co/a.png?a=1&b="2"')
    expect(h).toContain('max-width:100%')
    expect(h).toContain('&amp;')
    expect(h).toContain('&quot;')
  })
})
