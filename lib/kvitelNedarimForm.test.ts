import { describe, it, expect } from 'vitest'
import { formLayout, readableNedarimFields } from './kvitelNedarimForm'
import { parseRawFields } from './kvitelView'
import { brokenStoredLines } from './kvitelNedarimPull'

describe('formLayout: הרצף של הטופס בנדרים', () => {
  it('שלושה שדות לאדם, בקשה לפי המספר, גם כששם מתחיל ב"בת"', () => {
    const l = formLayout({ Field21: 'בן', Field20: 'שלמה דב', Field22: 'בת שבע חנה', Field23: 'משה', Field24: 'בן', Field25: 'רחל שינדל', Field1Max: 'הצלחה', Field2Max: 'רפואה' })!
    expect(l.persons).toEqual([
      { n: 1, name: 'שלמה דב', relation: 'בן', mother: 'בת שבע חנה', request: 'הצלחה' },
      { n: 2, name: 'משה', relation: 'בן', mother: 'רחל שינדל', request: 'רפואה' },
    ])
    expect(l.orphanRequests).toEqual([])
  })

  it('בלי שדה בן/בת, או מבנה אחר: null (חוזרים לזיהוי לפי תוכן)', () => {
    expect(formLayout({ Field1: 'משה בן שרה' })).toBeNull()
    expect(formLayout({ Field20: 'מאיר', Field21: 'בן', Field22: 'קילה', Field23: 'בקשה ארוכה מאוד '.repeat(6), Field24: 'בת', Field25: 'שרה', Field26: 'רחל' })).toBeNull()
  })
})

describe('readableNedarimFields: מה שמוצג במסך במקום השדות הגולמיים', () => {
  it('שורה לכל אדם ובקשה משלו, בלי MasofId ו-Field', () => {
    const raw = 'MasofId: 713\nField2Max: לרפואה שלימה\nID: 4561351\nCreatedDate: 10/12/2026 06:12:53\nField25: רחל שינדל\nField24: בן\nField21: בן\nField20: שלמה דב\nField23: משה\nField22: בת שבע חנה\nField1Max: להצלחה בכל העיינים'
    expect(readableNedarimFields(parseRawFields(raw))).toEqual([
      { key: 'מועד ההגשה', value: '10/12/2026 06:12:53' },
      { key: 'שם 1', value: 'שלמה דב בן בת שבע חנה' },
      { key: 'בקשה 1', value: 'להצלחה בכל העיינים' },
      { key: 'שם 2', value: 'משה בן רחל שינדל' },
      { key: 'בקשה 2', value: 'לרפואה שלימה' },
      { key: 'מספר ההגשה בנדרים', value: '4561351' },
    ])
  })

  it('בקשה בלי אדם מוצגת בנפרד ולא מחוברת לאדם אחר', () => {
    const out = readableNedarimFields(parseRawFields('Field20: יוטא טויבא\nField21: בת\nField22: רבקה\nField1Max: לרפואה\nField2Max: שכל צאצאי אברהם'))
    expect(out).toContainEqual({ key: 'בקשה 2 (בלי שם)', value: 'שכל צאצאי אברהם' })
    expect(out).toContainEqual({ key: 'בקשה 1', value: 'לרפואה' })
  })

  it('הגשה ישירה בלי שדות Field: כמו שהיא', () => {
    const f = [{ key: 'ClientName', value: 'כהן' }, { key: 'name1', value: 'משה' }]
    expect(readableNedarimFields(f)).toBe(f)
  })
})

describe('brokenStoredLines: איזו בקשה ישנה מתוקנת לפי מבנה הטופס', () => {
  const rec = { Field20: 'רפאל מאיר אליהו', Field21: 'בן', Field22: 'ברכה בת שבע' }
  it('"ברכה בת שבע" שהתפרק: מתוקן', () => {
    expect(brokenStoredLines([{ name: 'ברכה', parent_name: 'שבע' }], rec)).toBe(true)
  })
  it('שם ושם אם הפוכים: מתוקן', () => {
    expect(brokenStoredLines([{ name: 'רבקה', parent_name: 'אלחנן' }], { Field20: 'אלחנן', Field21: 'בן', Field22: 'רבקה' })).toBe(true)
  })
  it('בקשה תקינה: לא נוגעים', () => {
    expect(brokenStoredLines([{ name: 'רפאל מאיר אליהו', parent_name: 'ברכה בת שבע' }], rec)).toBe(false)
  })
  it('שם שהוקלד ידנית (לא מופיע בטופס): לא נוגעים', () => {
    expect(brokenStoredLines([{ name: 'תמר', parent_name: 'שרה' }], { Field20: 'בת שבע', Field21: 'בת', Field22: 'תמר' })).toBe(false)
    expect(brokenStoredLines([{ name: 'אליהו', parent_name: 'רחל' }], { Field20: 'אלי זונאבנד', Field21: 'בן', Field22: 'רחל' })).toBe(false)
  })
})

describe('brokenStoredLines: בלי לולאה', () => {
  it('"אהרן" לצד "אהרן בן אליעזר" (4475743): שם שלם, לא שבר', () => {
    const rec = { Field20: 'אהרן', Field21: 'בן', Field22: 'רחל', Field23: 'בנימין', Field24: 'בן', Field25: 'רחל', Field26: 'אהרן בן אליעזר', Field27: 'בן', Field28: 'בתיה' }
    expect(brokenStoredLines([{ name: 'אהרן', parent_name: 'רחל' }, { name: 'בנימין', parent_name: 'רחל' }, { name: 'אהרן בן אליעזר', parent_name: 'בתיה' }], rec)).toBe(false)
  })
})
