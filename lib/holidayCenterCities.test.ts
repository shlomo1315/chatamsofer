import { describe, it, expect } from 'vitest'
import { cityKey, canonicalCity, groupByCity, planRenameCity, type CityCenter } from './holidayCenterCities'

const c = (id: string, city: string, name: string, extra: Partial<CityCenter> = {}): CityCenter =>
  ({ id, city, name, region: 'center', is_active: true, ...extra })

const ALL = [
  c('1', 'בית שמש', 'נווה צבי'), c('2', 'בית שמש', 'רמה ב', { is_active: false }),
  c('3', 'פתח תקוה', 'מרכז'), c('4', 'ירושלים', 'גאולה', { region: 'jerusalem' }),
]

describe('כתיב עיר', () => {
  it('מפתח ההשוואה מתעלם מרווחים, מקפים וגרשיים', () => {
    expect(cityKey('פתח-תקוה')).toBe(cityKey(' פתח   תקוה '))
    expect(cityKey('מודיעין עילית')).toBe(cityKey("מודיעין-עילית"))
  })
  it('עיר שכבר קיימת מקבלת את הכתיב הקיים (מונע כפילות)', () => {
    expect(canonicalCity(['פתח תקוה'], 'פתח-תקוה')).toBe('פתח תקוה')
    expect(canonicalCity(['בית שמש'], '  בית   שמש ')).toBe('בית שמש')
  })
  it('עיר חדשה נשמרת כפי שהוקלדה, אחרי ניקוי רווחים', () => {
    expect(canonicalCity(['בית שמש'], '  אלעד ')).toBe('אלעד')
    expect(canonicalCity([], '   ')).toBe('')
  })
})

describe('קיבוץ לפי עיר', () => {
  it('מקבץ וסופר פעילים, ומאחד כתיבים שונים של אותה עיר', () => {
    const g = groupByCity([...ALL, c('5', 'בית-שמש', 'עין שמש')])
    const bs = g.find(x => x.city === 'בית שמש')!
    expect(bs.centers).toHaveLength(3); expect(bs.active).toBe(2)
    expect(g).toHaveLength(3)
  })
  it('חיפוש לפי עיר או לפי שם מוקד', () => {
    expect(groupByCity(ALL, 'פתח').map(x => x.city)).toEqual(['פתח תקוה'])
    expect(groupByCity(ALL, 'גאולה').map(x => x.city)).toEqual(['ירושלים'])
    expect(groupByCity(ALL, 'אין')).toEqual([])
  })
})

describe('שינוי שם עיר', () => {
  it('משנה את כל המוקדים של העיר, כולל מושבתים', () => {
    expect(planRenameCity(ALL, 'בית שמש', 'בית שמש א')).toEqual({ ok: true, ids: ['1', '2'], to: 'בית שמש א', merged: false })
  })
  it('מיזוג לעיר קיימת מקבל את הכתיב הקיים ומסומן כמיזוג', () => {
    expect(planRenameCity(ALL, 'בית שמש', 'פתח-תקוה')).toEqual({ ok: true, ids: ['1', '2'], to: 'פתח תקוה', merged: true })
  })
  it('מיזוג שיוצר שני מוקדים בשם זהה נחסם', () => {
    const r = planRenameCity([...ALL, c('6', 'פתח תקוה', 'נווה צבי')], 'בית שמש', 'פתח תקוה')
    expect(r.ok).toBe(false)
  })
  it('עיר שלא קיימת או שם ריק נדחים', () => {
    expect(planRenameCity(ALL, 'חיפה', 'עכו').ok).toBe(false)
    expect(planRenameCity(ALL, 'בית שמש', '  ').ok).toBe(false)
  })
})
