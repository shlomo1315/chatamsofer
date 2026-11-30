import { describe, it, expect } from 'vitest'
import { parseCentersTable, parseRegion, matchCenterHeader } from './holidayCenterImport'

describe('parseCentersTable', () => {
  it('סדר השורות בקובץ הוא סדר ההשמעה', () => {
    const r = parseCentersTable([
      ['עיר', 'שם המוקד', 'כתובת'],
      ['ירושלים', 'רוממה', 'שרי ישראל 5'],
      ['בני ברק', 'רבי עקיבא', null],
      ['אלעד', 'אלעד', 'רבי מאיר 1'],
      ['ירושלים', 'גאולה', null],
    ])
    expect(r.missingColumns).toEqual([])
    // מספר העיר הוא ההקשה בטלפון: רץ לפי הופעה ראשונה, משותף לכל מוקדי העיר.
    expect(r.centers.map(c => [c.name, c.sort_order])).toEqual([
      ['רוממה', 1], ['רבי עקיבא', 2], ['אלעד', 3], ['גאולה', 1],
    ])
    expect(r.centers[1].address).toBeNull()
  })

  it('מוצא את שורת הכותרות גם מתחת לכותרת גדולה', () => {
    const r = parseCentersTable([
      ['מוקדי חנוכה תשפ״ז'],
      [],
      ['מוקד', 'עיר', 'אזור', 'קיבולת'],
      ['גאולה', 'ירושלים', 'ירושלים והסביבה', '300'],
    ])
    expect(r.centers).toHaveLength(1)
    expect(r.centers[0]).toMatchObject({ row: 4, city: 'ירושלים', name: 'גאולה', region: 'jerusalem', capacity: 300 })
  })

  it('בלי עמודות עיר ומוקד — מחזיר עמודות חסרות', () => {
    expect(parseCentersTable([['כתובת', 'טלפון']]).missingColumns).toEqual(['city', 'name'])
  })

  it('שורות ריקות מדולגות, שורה חסרה נדחית, כפילות נשמרת פעם אחת', () => {
    const r = parseCentersTable([
      ['עיר', 'שם מוקד', 'אזור', 'קיבולת'],
      ['', '', '', ''],
      ['ירושלים', '', '', ''],
      ['צפת', 'מרכז', 'גליל', ''],
      ['חיפה', 'הדר', 'צפון', 'הרבה'],
      ['בית שמש', 'א', '', 'ללא'],
      [' בית  שמש ', 'א', '', ''],
    ])
    expect(r.errors).toEqual([
      { row: 3, message: 'חסר שם מוקד' },
      { row: 4, message: 'אזור לא מזוהה: "גליל"' },
      { row: 5, message: 'קיבולת לא תקינה: "הרבה"' },
    ])
    expect(r.centers).toHaveLength(1)
    expect(r.centers[0]).toMatchObject({ city: 'בית שמש', region: null, capacity: null, sort_order: 1 })
    expect(r.duplicates).toEqual(['בית שמש — א'])
  })

  it('בלי עמודת קיבולת — לא נוגעים בקיבולת (undefined)', () => {
    const r = parseCentersTable([['עיר', 'מוקד'], ['אשדוד', 'רובע ז']])
    expect(r.centers[0].capacity).toBeUndefined()
  })

  it('טלפון שנשמר כמספר מקבל בחזרה את האפס', () => {
    const r = parseCentersTable([['עיר', 'מוקד', 'טלפון'], ['ירושלים', 'גאולה', 21234567], ['חיפה', 'הדר', '04-8123456']])
    expect(r.centers.map(c => c.phone)).toEqual(['021234567', '04-8123456'])
  })
})

describe('parseRegion / matchCenterHeader', () => {
  it('ממיר אזורים בעברית ובאנגלית', () => {
    expect(parseRegion('מרכז')).toBe('center')
    expect(parseRegion('south')).toBe('south')
    expect(parseRegion('')).toBeNull()
    expect(parseRegion('חו"ל')).toBe('invalid')
  })
  it('מזהה כותרות עם גרשיים ורווחים', () => {
    expect(matchCenterHeader(' שם  המוקד* ')).toBe('name')
    expect(matchCenterHeader('טל׳')).toBe('phone')
    expect(matchCenterHeader('הערות')).toBeNull()
  })
})
