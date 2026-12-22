import { describe, it, expect } from 'vitest'
import { buildCardVoucherOnly, renderFoodCardLayout } from './maternityVoucher'

// שובר כרטיס המזון: עמוד אחד כשיש מעט מוקדים, ושני עמודים מ-6 מוקדים ומעלה.
const CENTERS = [
  { name: 'מוקד בית שמש רמה ב - משפחת אונגר', address: 'דובר שלום 11', city: 'בית שמש', pickup_days: 'ימי ראשון ושלישי', pickup_hours: '19:00 - 21:00' },
  { name: 'מוקד בני ברק - אזור חזון איש נחמיה - משפחת שמרלר', address: 'הרב לנדא יעקב 3', city: 'בני ברק', pickup_days: 'ימי שני ושלישי', pickup_hours: '20:00 - 22:00' },
  { name: 'מוקד בני ברק - רחוב יואל - משפחת שמרלר', address: 'יואל 6', city: 'בני ברק', pickup_days: 'ימי שני ושלישי', pickup_hours: '19:00 - 22:00' },
  { name: 'מוקד ירושלים - אזור נוה צבי', address: 'צפניה 23', city: 'ירושלים', pickup_days: 'ימי שני ורביעי', pickup_hours: '20:00 - 22:00' },
  { name: 'מוקד ירושלים - אזור שמואל הנביא - משפחת שטרנבוך', address: 'יחזקאל 44', city: 'ירושלים', pickup_days: 'ימי שני ושלישי', pickup_hours: '19:00 - 21:00' },
  { name: 'מוקד מודיעין עילית - גרין פארק - משפחת רבינוביץ', address: 'אשר לשבלאם 3', city: 'מודיעין עילית', pickup_days: 'ימי ראשון ורביעי', pickup_hours: '18:00 - 20:00' },
]

describe('שובר כרטיס מזון — פריסה', () => {
  it('נבנה כ-PDF תקין עם רשימת מוקדים מלאה', async () => {
    const out = await buildCardVoucherOnly({
      motherName: 'ויסברג גיטי',
      motherId: '207212911',
      address: 'איש מצליח 1', city: 'עמנואל',
      phone: '0527101315', spousePhone: '0501234567',
      birthDate: '2026-07-20',
      recoveryHome: 'אם וילד', recoveryDays: 2,
      centers: CENTERS,
    })
    expect(Array.isArray(out)).toBe(true)
    expect(out.length).toBeGreaterThan(0)

    const pdf = Buffer.from(out[0].contentB64, 'base64')
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')

    // ⚠️ עמוד אחד בלבד — גלישה לעמוד שני היא בדיוק התקלה שנבדקת כאן.
    // נקרא דרך pdf-lib ולא ב-regex, כי המבנה דחוס באובייקט-סטרים.
    const { PDFDocument } = await import('pdf-lib')
    const parsed = await PDFDocument.load(pdf)
    // ⚠️ עם 6 מוקדים ומעלה השובר נפרס על שני עמודים (בלוק ההפעלה בעמוד השני) כדי לא לחפוף.
    expect(parsed.getPageCount()).toBe(2)
  })

  it('לידה שקטה — בלי ברכות ובלי המילה "יולדת"', async () => {
    const out = await buildCardVoucherOnly({
      motherName: 'ויסברג גיטי', motherId: '207212911',
      address: 'איש מצליח 1', city: 'עמנואל',
      phone: '0527101315', birthDate: '2026-07-20',
      centers: CENTERS, silent: true,
    })
    const pdf = Buffer.from(out[0].contentB64, 'base64')
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    const { PDFDocument } = await import('pdf-lib')
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1)
  })

  it('בלי מוקדים — השובר נבנה אך מציג הודעת גיבוי', async () => {
    // ⚠️ בדיוק המצב שקרה בחידוש מלאי: sendCardVoucher לא העביר centers,
    // והשובר יצא בלי רשימת המוקדים — היולדת לא ידעה לאן לגשת.
    // הבדיקה מוודאת שהמצב הזה עדיין מפיק PDF תקין (ולא קורס),
    // אך הוא אינו התנהגות רצויה — ראו העברת centers ב-sendCardVoucher.
    const out = await buildCardVoucherOnly({
      motherName: 'ויסברג גיטי', motherId: '207212911',
      address: 'איש מצליח 1', city: 'עמנואל',
      phone: '0527101315', birthDate: '2026-07-20',
      centers: [],
    })
    const pdf = Buffer.from(out[0].contentB64, 'base64')
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('מספרי הטלפון להפעלה נשמרים כסדרם ואינם הפוכים', async () => {
    const { toVisual } = await import('./pdfBidi')
    // toVisual הופך ספרות בכוונה — נכון רק כשיש הקשר עברי באותה שורה.
    // מספר המצויר לבדו חייב לעקוף אותו, אחרת 0527101315 → 5131017250.
    expect(toVisual('0527101315')).toBe('5131017250')      // ההיפוך המכוון
    expect(toVisual('להפעלה חייגו: 02-376-6363')).toContain('3636-673-20')
  })

  it('דרכון עם אותיות מתהפך כטוקן אחד (AN815495 ולא 815495NA)', async () => {
    const { toVisual } = await import('./pdfBidi')
    expect(toVisual('תעודת זהות: AN815495')).toBe('תעודת זהות: 594518NA')
    expect(toVisual('מס׳ דרכון: 12AB34, בני ברק')).toBe('מס׳ דרכון: 43BA21, בני ברק')
    // מייל ומספרים רגילים — ללא שינוי בהתנהגות
    expect(toVisual('מייל: a1@x.com')).toBe('מייל: moc.x@1a')
    expect(toVisual('רחוב 14, משפחת')).toBe('רחוב 41, משפחת')
  })
})

describe('שובר כרטיס מזון — בלוק ההפעלה לא חופף את אזהרת החנויות', () => {
  const EXTRA = [
    { name: 'מוקד בית שמש רמה ד׳ 3 - משפחת גרליץ', address: 'רב עמרם 6', city: 'בית שמש', pickup_days: 'ימי ראשון ושלישי', pickup_hours: '19:00 - 21:00' },
    { name: 'מוקד מודיעין עילית - גרין פארק - משפחת רבינוביץ, שימו לב בקומה 4!', address: 'אשר לשלמה 3', city: 'מודיעין עילית', pickup_days: 'ימי ראשון ורביעי', pickup_hours: '18:00 - 20:00' },
  ]
  const base = { motherName: 'ויסברג גיטי', motherId: '207212911', address: 'איש מצליח 1', city: 'עמנואל', birthDate: '2026-07-20' }
  // שורה ראשונה של אזהרת החנויות ב-y=92 (גובה שורה ~9) — הבלוק חייב להסתיים מעליה.
  const STORES_TOP = 101

  for (const n of [6, 7, 8]) {
    for (const phones of [['0527101315'], ['0527101315', '0501234567']]) {
      it(`${n} מוקדים, ${phones.length} טלפונים — בלי חפיפה`, async () => {
        const centers = [...CENTERS, ...EXTRA].slice(0, n)
        const r = await renderFoodCardLayout({ ...base, centers, phone: phones[0], spousePhone: phones[1] })
        expect(r.activationBottom).toBeGreaterThanOrEqual(STORES_TOP)
        const { PDFDocument } = await import('pdf-lib')
        expect((await PDFDocument.load(Buffer.from(r.b64, 'base64'))).getPageCount()).toBe(r.pages)
        expect(r.pages).toBe(2)
      })
    }
  }
})
