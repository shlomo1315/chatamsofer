import { describe, it, expect } from 'vitest'
import { cleanAidTemplates, parseAidTemplates, appendTemplate, DEFAULT_AID_TEMPLATES } from './aidTemplates'

describe('תבניות ההודעה למבקש', () => {
  it('לא נשמר מעולם → ברירת המחדל; רשימה ריקה שנשמרה → ריקה', () => {
    expect(parseAidTemplates(null)).toEqual(DEFAULT_AID_TEMPLATES)
    expect(parseAidTemplates('[]')).toEqual([])
    expect(parseAidTemplates('not json')).toEqual(DEFAULT_AID_TEMPLATES)
  })
  it('ניקוי: חובה תווית וטקסט, בלי כפילות, רווחים', () => {
    const out = cleanAidTemplates([
      { label: '  שנה  אחרונה ', text: ' שימו לב: הגשתם כבר בקשה בשנה האחרונה. ' },
      { label: 'שנה אחרונה', text: 'כפול' },
      { label: '', text: 'בלי תווית' },
      { label: 'בלי טקסט', text: '  ' },
      'זבל',
    ])
    expect(out).toEqual([{ label: 'שנה אחרונה', text: 'שימו לב: הגשתם כבר בקשה בשנה האחרונה.' }])
    expect(cleanAidTemplates({})).toEqual([])
  })
  it('תקרה של 30', () => {
    expect(cleanAidTemplates(Array.from({ length: 40 }, (_, i) => ({ label: `t${i}`, text: 'x' }))).length).toBe(30)
  })
  it('הוספה להודעה: ריקה → התבנית, אחרת בשורה חדשה', () => {
    expect(appendTemplate('', 'א')).toBe('א')
    expect(appendTemplate('שלום  \n', 'א')).toBe('שלום\n\nא')
  })
})

describe('תבנית "הגשה בשנה האחרונה" (16.12)', () => {
  it('בברירת המחדל, ונוספת לרשימה שמורה רק כשאין בה', async () => {
    const { LAST_YEAR_TEMPLATE, withTemplate } = await import('./aidTemplates')
    expect(DEFAULT_AID_TEMPLATES).toContainEqual(LAST_YEAR_TEMPLATE)
    const saved = [{ label: 'א', text: 'ב' }]
    expect(withTemplate(saved, LAST_YEAR_TEMPLATE)).toEqual([...saved, LAST_YEAR_TEMPLATE])
    expect(withTemplate([LAST_YEAR_TEMPLATE], LAST_YEAR_TEMPLATE)).toEqual([LAST_YEAR_TEMPLATE])
  })
})
