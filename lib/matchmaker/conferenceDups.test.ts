import { describe, it, expect } from 'vitest'
import { findDuplicates, nameTokens, sameName } from './conference'

const row = (id: string, name: string, phone: string, caller = '', at = `2026-12-1${id}T10:00:00Z`) =>
  ({ id, name_text: name, phone, caller_phone: caller, created_at: at })

describe('nameTokens', () => {
  it('מתעלם מתוארים, פיסוק, אותיות סופיות ו/י', () => {
    expect(nameTokens('הרב ברקוביץ\' משה.')).toEqual(['ברקבצ', 'משה'])
    expect(nameTokens('ווייס')).toEqual(nameTokens('וייס'))
  })
})

describe('sameName', () => {
  it('סדר הפוך', () => expect(sameName('פנחס קראוס', 'קראוס פנחס')).toBe(true))
  it('שם קצר בתוך שם ארוך', () => expect(sameName('ווייס משה', 'משה שמואל ווייס')).toBe(true))
  it('אות אחת שונה בשם משפחה (שגיאת תמלול)', () => expect(sameName('אברהם פלדמן', 'אברהם יעקב פרידמן')).toBe(true))
  it('אותו שם פרטי ומשפחה אחרת — לא', () => expect(sameName('חיים מאיר האס', 'חיים מאיר כהן')).toBe(false))
  it('מילה אחת בלבד — לא', () => expect(sameName('מרדכי', 'מרדכי')).toBe(false))
  it('מילה קצרה לא נסלחת', () => expect(sameName('משה כהן', 'משה כץ')).toBe(false))
  it('מילה חוזרת לא נספרת פעמיים', () => expect(sameName('משה משה', 'משה כהן')).toBe(false))
})

describe('findDuplicates', () => {
  it('מקבץ שם דומה ומתקשר מנייד של נרשם אחר, ומשאיר את השאר', () => {
    const m = findDuplicates([
      row('1', 'פנחס קראוס', '0533190319'),
      row('2', 'קראוס פנחס', '0527626196'),
      row('3', 'אהרן ברנדווין', '0527642392', '0527642392'),
      row('4', '', '0527164239', '0527642392'),
      row('5', 'שמואל כהן', '0504126003'),
    ])
    expect(m.get('1')).toEqual({ group: 1, reasons: ['name'], others: ['2'] })
    expect(m.get('2')?.group).toBe(1)
    expect(m.get('4')).toEqual({ group: 2, reasons: ['caller'], others: ['3'] })
    expect(m.has('5')).toBe(false)
  })
})
