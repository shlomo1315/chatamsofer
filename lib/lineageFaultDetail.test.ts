import { describe, it, expect } from 'vitest'
import { faultDetailHtml, faultSentence, normalizeFaultDetail, SAMPLE_FAULT_DETAIL, type FaultDetail } from './lineageFaultDetail'
import { lineageFaultEmail } from './lineageFaultEmail'
import { CHAIN_TOKEN, DEFAULT_LINEAGE_FAULT_TEMPLATE } from './lineageFaultNotice'
import { FIX_BOLD_WARNING } from './lineageFixSenders'

const detail: FaultDetail = SAMPLE_FAULT_DETAIL

describe('הפירוט האישי במייל תקלה בסדר הדורות', () => {
  it('מציג את כל סדר הדורות, מסמן את הדור הכושל ומסביר בדיוק', () => {
    const html = faultDetailHtml(detail)
    for (const p of detail.path) expect(html).toContain(`דור ${p.generation}`)
    expect(html).toContain('ר׳ משה &larr; כאן התקלה')
    expect(faultSentence(detail)).toBe('שימו לב, בדור 5 בחרתם "ר׳ משה" כבן של ר׳ עקיבא, ודור זה אינו מופיע במערכת שלנו בסדר הזה. ברשימה המאושרת מופיעים בדור 5 אחרי ר׳ עקיבא: ר׳ שמעון, ר׳ אברהם.')
    expect(html).toContain('אסור להזין ידנית דור שכבר קיים')
    expect(html).toContain(`<strong style="color:#0f172a;">${FIX_BOLD_WARNING}</strong>`)
    expect(html).toContain('mailto:t@chasamsofer.info')
  })

  it('דור כושל בלי שם: שורה מסומנת "לא נבחר"', () => {
    const d: FaultDetail = { kind: 'not_in_ref', failedGeneration: 4, path: detail.path.slice(0, 3), expected: ['ר׳ עקיבא'] }
    expect(faultSentence(d)).toContain('בדור 4 לא נבחר שם אחרי השבט סופר')
    expect(faultDetailHtml(d)).toContain('(לא נבחר) &larr; כאן התקלה')
  })

  it('משפחה בתוך חמשת הדורות, ובלי סדר דורות כלל', () => {
    expect(faultSentence({ ...detail, kind: 'too_shallow', failedGeneration: 4, expected: [] })).toContain('יושבת בדור 4')
    expect(faultSentence({ kind: 'no_lineage', failedGeneration: null, path: [], expected: [] })).toContain('לא נרשם אצלנו סדר דורות')
  })

  it('שם דור עם HTML מנוטרל', () => {
    const html = faultDetailHtml({ ...detail, path: [{ generation: 5, name: '<img src=x onerror=alert(1)>' }] })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })

  it('normalizeFaultDetail מסנן קלט מהמסך', () => {
    expect(normalizeFaultDetail(null)).toBeNull()
    const d = normalizeFaultDetail({ kind: 'evil', failedGeneration: 999, path: [{ generation: 'x', name: 'a' }, { generation: 2, name: 'ב' }], expected: Array(20).fill('ש') })
    expect(d).toEqual({ kind: null, failedGeneration: null, path: [{ generation: 2, name: 'ב' }], expected: Array(8).fill('ש') })
  })
})

describe('lineageFaultEmail עם פירוט', () => {
  it('הפירוט במקום השדה, ובלי "אין להשיב"', () => {
    const { html } = lineageFaultEmail({ recipientName: 'כהן', link: 'https://x/l', template: DEFAULT_LINEAGE_FAULT_TEMPLATE, detail })
    expect(html).not.toContain(CHAIN_TOKEN)
    expect(html).toContain('כאן התקלה')
    expect(html).not.toContain('אין להשיב')
    // הפירוט בא אחרי משפט התקלה ולפני הכפתור
    expect(html.indexOf('בבדיקת המאגר')).toBeLessThan(html.indexOf('סדר הדורות כפי שהוא רשום'))
    expect(html.indexOf('סדר הדורות כפי שהוא רשום')).toBeLessThan(html.indexOf('https://x/l'))
  })

  it('נוסח ישן בלי השדה: הפירוט נוסף בסוף הגוף', () => {
    const old = { ...DEFAULT_LINEAGE_FAULT_TEMPLATE, bodyHtml: '<p>שלום {{שם המשפחה}}</p>' }
    const { html } = lineageFaultEmail({ recipientName: 'כהן', link: 'https://x/l', template: old, detail })
    expect(html.indexOf('שלום כהן')).toBeLessThan(html.indexOf('כאן התקלה'))
  })

  it('בלי פירוט השדה נמחק', () => {
    const { html } = lineageFaultEmail({ recipientName: 'כהן', link: 'https://x/l', template: DEFAULT_LINEAGE_FAULT_TEMPLATE })
    expect(html).not.toContain(CHAIN_TOKEN)
    expect(html).not.toContain('כאן התקלה')
  })
})
