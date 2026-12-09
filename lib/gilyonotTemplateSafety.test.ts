import { describe, expect, it } from 'vitest'
import { hebrewMonthLabel, refreshHeichalotMonth } from '@/lib/gilyonotHeichalot'
import { copyName, pickDefaultTemplate } from '@/lib/gilyonotDefaultTemplate'

// חודש ההיכלות לפי התאריך, ועותק תבנית שלא תופס את מקום המקור.
describe('חודש ההיכלות', () => {
  it('כ"ח כסלו = כסלו, ל\' כסלו (ראש חודש) = טבת, א\' טבת = טבת', () => {
    expect(hebrewMonthLabel(new Date('2026-12-08T10:00:00Z'))).toBe('כסלו')
    expect(hebrewMonthLabel(new Date('2026-12-10T10:00:00Z'))).toBe('טבת')
    expect(hebrewMonthLabel(new Date('2026-12-11T10:00:00Z'))).toBe('טבת')
  })

  it('נושא שמור בתבנית מתעדכן לחודש הנוכחי, והשאר נשאר', () => {
    const s = 'גיליון "היכל החתם סופר", גיליון פ\'\'ד, פרשת ויגש | הקובץ החדש "היכלות" - חודש כסלו'
    expect(refreshHeichalotMonth(s, new Date('2026-12-15T10:00:00Z'))).toBe(s.replace('כסלו', 'טבת'))
    expect(refreshHeichalotMonth('בלי היכלות', new Date('2026-12-15T10:00:00Z'))).toBe('בלי היכלות')
  })
})

describe('שכפול תבנית', () => {
  it('שם פנוי לעותק', () => {
    expect(copyName('גיליון החתם סופר', [])).toBe('גיליון החתם סופר - עותק')
    expect(copyName('גיליון החתם סופר', ['גיליון החתם סופר - עותק'])).toBe('גיליון החתם סופר - עותק 2')
    expect(copyName('גיליון החתם סופר - עותק', ['גיליון החתם סופר - עותק'])).toBe('גיליון החתם סופר - עותק 2')
  })

  it('ברירת המחדל נשארת המקור גם כשהעותק חדש יותר', () => {
    const list = [{ name: 'גיליון החתם סופר - עותק' }, { name: 'גיליון החתם סופר' }]
    expect(pickDefaultTemplate(list)?.name).toBe('גיליון החתם סופר')
    expect(pickDefaultTemplate([{ name: 'גיליון החתם סופר - עותק' }])?.name).toBe('גיליון החתם סופר - עותק')
  })
})
