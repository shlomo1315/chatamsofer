import { describe, it, expect } from 'vitest'
import { gilyonFileName } from './gilyonotFileName'

describe('gilyonFileName', () => {
  it('שם הגיליון עם הסיומת המקורית, בלי שם הקובץ מהמחשב', () => {
    expect(gilyonFileName({ title: 'גיליון החתם סופר', parasha: 'חיי שרה' }, 'רכסים — רשימה לראש המוקד.PDF')).toBe('פרשת חיי שרה.pdf')
  })
  it('"פרשת" שכבר נכתב בשדה לא מוכפל', () => {
    expect(gilyonFileName({ title: 'ג', parasha: 'פרשת ויחי' }, 'x.pdf')).toBe('פרשת ויחי.pdf')
  })
  it('בלי פרשה משתמשים בנושא, ומנקים תווים אסורים ושומרים עברית', () => {
    expect(gilyonFileName({ title: 'גיליון: "מיוחד"/א', parasha: '' }, 'x.docx')).toBe('גיליון מיוחד א.docx')
  })
})

describe('attachmentDisposition', () => {
  it('שם עברי: filename בטוח ו-filename* מקודד כראוי', async () => {
    const { attachmentDisposition } = await import('./gilyonotFileName')
    const cd = attachmentDisposition('פרשת וירא.pdf')
    expect(cd).toBe(`attachment; filename="gilyon.pdf"; filename*=UTF-8''${encodeURIComponent('פרשת וירא.pdf')}`)
    expect(cd.split('filename="')[1].split('"')[0]).toMatch(/^[\x20-\x7e]+$/)
  })
})
