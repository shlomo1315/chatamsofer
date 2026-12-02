import { describe, it, expect } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { buildHolidayVoucher, HOLIDAY_VOUCHER_DEFAULTS, type HolidayVoucherData } from './holidayVoucher'
import * as chanukah from './chanukahVoucher'

// 🔴 02.12: שובר חנוכה בעיצוב נפרד בשחור-לבן, נבחר לפי שם החלוקה.
const base: HolidayVoucherData = {
  familyName: 'משפחת ישראלי', centerLabel: 'ירושלים · אזור נווה צבי', centerAddress: 'רחוב לדוגמה 12',
  centerHours: "יום א' כ״ז בכסלו · 17:00–21:00", centerPhone: '02-0000000',
  distributionName: 'חלוקת חנוכה תשפ״ז', amount: 250, phones: ['0501234567'], texts: HOLIDAY_VOUCHER_DEFAULTS,
}

describe('isChanukahDistribution', () => {
  it('מזהה חנוכה בכל צורת שם', () => {
    expect(chanukah.isChanukahDistribution('חנוכה')).toBe(true)
    expect(chanukah.isChanukahDistribution('חלוקת חנוכה תשפ״ז')).toBe(true)
  })
  it('תשרי / ריק — לא חנוכה', () => {
    expect(chanukah.isChanukahDistribution('חלוקת תשרי תשפ״ז')).toBe(false)
    expect(chanukah.isChanukahDistribution(null)).toBe(false)
  })
})

describe('buildChanukahVoucher', () => {
  it('מפיק עמוד A4 אחד', async () => {
    const doc = await PDFDocument.load(await buildHolidayVoucher(base))
    expect(doc.getPageCount()).toBe(1)
  })
  it('נתונים ארוכים לא גולשים מהמסגרת', async () => {
    await buildHolidayVoucher({
      ...base,
      familyName: 'משפחת רוזנבלום-שטיינברג הלוי',
      centerLabel: 'בית שמש · רמת בית שמש ג׳ · קריית ספר ובית מדרש היכל',
      centerHours: "יום א' 17:00–21:00 · יום ב' 17:00–22:30 · יום ג' 18:00–21:00 · יום ד' 18:00–21:00",
      phones: ['0501234567', '0527654321', '025555555'],
    })
    expect(chanukah.lastChanukahBottom).toBeGreaterThan(0)
    expect(chanukah.lastChanukahBottom).toBeLessThanOrEqual(chanukah.CHANUKAH_BOTTOM_LIMIT)
  })
  it('🔴 התוכן המחייב נשמר: ימים ושעות, חובת הדפסה, הפעלה. ת"ז אינה נדרשת', () => {
    const all = [...chanukah.CHANUKAH_TEXTS.timesStrict, ...chanukah.CHANUKAH_TEXTS.rules.map(r => r.t)].join(' ')
    expect(all).toContain('בשום אופן אין לבוא בימים ושעות אחרות')
    expect(all).toContain('חובה להדפיס')
    expect(all).toContain('02-376-6363')
    expect(all).not.toMatch(/תעודת זהות|ת״ז/)
  })
})
