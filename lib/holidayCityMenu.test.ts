import { describe, it, expect } from 'vitest'
import { citiesByNumber, cityMenuText, findCityByNumber } from './holidayCityMenu'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 תפריט הערים בשלוחה — לפי מספרי העיר שנקבעו מראש.
//
// ⚠️ המספר אינו מיקום ברשימה אלא ערך *קבוע* לכל עיר (sort_order), שנקבע
// ברשימת המוקדים ואפשר לפרסם אותו מראש. אילו היה נגזר מהמיקום, סגירת
// עיר אחת הייתה מזיזה את כל המספרים שאחריה — והמשפחות שכבר יודעות
// "אלעד זה 7" היו מגיעות למוקד אחר.
//
// ⚠️ הנתונים בטסטים הם מהרשימה האמיתית (26 מוקדים ב-18 ערים).
// ─────────────────────────────────────────────────────────────────────────────

const c = (id: string, city: string, name: string, sort_order: number) =>
  ({ id, city, name, region: 'center', sort_order })

// מדגם מייצג: ירושלים (5 מוקדים), בני ברק (4), בית שמש (2), אלעד (1)
const CENTERS = [
  c('j1', 'ירושלים', 'אזור נווה צבי', 1),
  c('j2', 'ירושלים', 'אזור שמואל הנביא', 1),
  c('j3', 'ירושלים', 'אזור מאה שערים', 1),
  c('b1', 'בני ברק', 'אזור סקולוב', 2),
  c('b2', 'בני ברק', 'אזור ויז׳ניץ', 2),
  c('s1', 'בית שמש', 'רמה ב׳', 3),
  c('s2', 'בית שמש', 'רמה ד׳', 3),
  c('e1', 'אלעד', '', 7),
]

describe('citiesByNumber — קיבוץ לפי מספר העיר', () => {
  it('כל עיר מופיעה פעם אחת, עם המוקדים שלה', () => {
    const cities = citiesByNumber(CENTERS)
    expect(cities.map(x => x.city)).toEqual(['ירושלים', 'בני ברק', 'בית שמש', 'אלעד'])
    expect(cities[0].centers).toHaveLength(3)
    expect(cities[3].centers).toHaveLength(1)
  })

  it('🔴 המספר נשמר מהנתונים ואינו מיקום ברשימה', () => {
    const cities = citiesByNumber(CENTERS)
    expect(cities.find(x => x.city === 'אלעד')?.number).toBe(7)
  })

  it('⚠️ ממוין לפי המספר — כדי שההקראה תהיה 1,2,3 ולא אקראית', () => {
    const shuffled = [CENTERS[7], CENTERS[5], CENTERS[0]]
    expect(citiesByNumber(shuffled).map(x => x.number)).toEqual([1, 3, 7])
  })

  it('רשימה ריקה אינה קורסת', () => {
    expect(citiesByNumber([])).toEqual([])
  })
})

describe('findCityByNumber — 🔴 ההקשה מוצאת את העיר הנכונה', () => {
  it('הקשה 7 מגיעה לאלעד ולא לעיר השביעית ברשימה', () => {
    // ⚠️ זה הלב: אלעד היא הרביעית ברשימה אך מספרה 7.
    expect(findCityByNumber(CENTERS, '7')?.city).toBe('אלעד')
  })

  it('הקשה 1 מגיעה לירושלים', () => {
    expect(findCityByNumber(CENTERS, '1')?.city).toBe('ירושלים')
  })

  it('מספר שאינו קיים → null, ולא העיר הראשונה', () => {
    expect(findCityByNumber(CENTERS, '9')).toBeNull()
    expect(findCityByNumber(CENTERS, '')).toBeNull()
    expect(findCityByNumber(CENTERS, 'abc')).toBeNull()
  })

  it('⚠️ אפס אינו עיר — הקשה שגויה ולא ברירת מחדל', () => {
    expect(findCityByNumber(CENTERS, '0')).toBeNull()
  })
})

describe('cityMenuText — נוסח ההקראה', () => {
  it('מקריא כל עיר עם המספר שלה', () => {
    const txt = cityMenuText(citiesByNumber(CENTERS))
    expect(txt).toContain('לירושלים הקישו 1')
    expect(txt).toContain('לאלעד הקישו 7')
  })

  it('⚠️ הסדר בהקראה עולה', () => {
    const txt = cityMenuText(citiesByNumber(CENTERS))
    expect(txt.indexOf('לירושלים')).toBeLessThan(txt.indexOf('לאלעד'))
  })
})

describe('🔴 עיר בלי מספר תקין — לא מוקראת "הקישו 0"', () => {
  // המצב שנמצא במסד ב-2.12.2026: כל המוקדים עם sort_order = 0.
  const ZERO = [c('j1', 'ירושלים', 'א', 0), c('j2', 'ירושלים', 'ב', 0), c('b1', 'בני ברק', 'א', 0), c('e1', 'אלעד', '', 0)]

  it('כל עיר מקבלת מספר רץ שונה מ-1, לפי סדר האלף-בית', () => {
    expect(citiesByNumber(ZERO).map(x => `${x.number}:${x.city}`)).toEqual(['1:אלעד', '2:בני ברק', '3:ירושלים'])
    expect(cityMenuText(citiesByNumber(ZERO))).not.toContain('הקישו 0')
  })

  it('ההקשה מגיעה לאותה עיר שהוקראה', () => {
    expect(findCityByNumber(ZERO, '3')?.city).toBe('ירושלים')
    expect(findCityByNumber(ZERO, '3')?.centers).toHaveLength(2)
  })

  it('מספר תקין נשמר, ועיר בלי מספר או עם מספר כפול מקבלת את הבא אחרי הגבוה', () => {
    const mixed = [c('j1', 'ירושלים', '', 1), c('b1', 'בני ברק', '', 1), c('e1', 'אלעד', '', 7), c('a1', 'אשדוד', '', 0)]
    expect(citiesByNumber(mixed).map(x => `${x.number}:${x.city}`)).toEqual(['1:ירושלים', '7:אלעד', '8:אשדוד', '9:בני ברק'])
  })

  it('נוסח השורה ניתן לעריכה, וברירת המחדל זהה למה שנשמע עד היום', () => {
    const cities = citiesByNumber([c('j1', 'ירושלים', '', 1), c('e1', 'אלעד', '', 7)])
    expect(cityMenuText(cities)).toBe('לירושלים הקישו 1 לאלעד הקישו 7')
    expect(cityMenuText(cities, 'עבור {city} הקש {number}')).toBe('עבור ירושלים הקש 1 עבור אלעד הקש 7')
  })


  it('🔴 יותר מ-9 ערים בלי מספר → 10 ואילך, כולם דו-ספרתיים (בלי 1 מול 10)', () => {
    const many = Array.from({ length: 12 }, (_, i) => c(`x${i}`, `עיר ${String.fromCharCode(0x5d0 + i)}`, '', 0))
    const nums = citiesByNumber(many).map(x => x.number)
    expect(nums[0]).toBe(10)
    expect(nums.at(-1)).toBe(21)
    expect(nums.every(n => String(n).length === 2)).toBe(true)
  })
})
