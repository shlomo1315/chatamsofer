import { describe, expect, it } from 'vitest'
import { SEDARIM, TRACTATES, TOTAL_DAFIM, dafCount, dafLetters, rangeLabel, tractateByKey, tractatesOf } from './catalog'
import { checkRange, currentCycle, freeSegments, isRangeFree, mergeRanges, takenCount } from './rules'

describe('מאגר הש"ס', () => {
  it('40 מסכתות, 2,711 דפים — אורך מחזור הדף היומי', () => {
    expect(TRACTATES).toHaveLength(40)
    expect(TOTAL_DAFIM).toBe(2711)
  })
  it('כל מסכת שייכת לסדר קיים ומפתח ייחודי', () => {
    expect(new Set(TRACTATES.map((t) => t.key)).size).toBe(40)
    for (const t of TRACTATES) expect(SEDARIM.some((s) => s.key === t.seder)).toBe(true)
    expect(SEDARIM.map((s) => tractatesOf(s.key).length)).toEqual([1, 12, 7, 8, 11, 1])
  })
  it('קינים, תמיד ומידות — כמו בדף היומי', () => {
    expect(tractateByKey('kinnim')).toMatchObject({ firstDaf: 23, lastDaf: 25 })
    expect(tractateByKey('tamid')).toMatchObject({ firstDaf: 26, lastDaf: 33 })
    expect(tractateByKey('middot')).toMatchObject({ firstDaf: 34, lastDaf: 37 })
    expect(dafCount(tractateByKey('berachot')!)).toBe(63)
  })
  it('תוויות בעברית', () => {
    expect(dafLetters(2)).toBe('ב׳')
    expect(rangeLabel(tractateByKey('berachot')!, 2, 64)).toBe('ברכות (כל המסכת)')
    expect(rangeLabel(tractateByKey('shabbat')!, 10, 20)).toBe('שבת י׳–כ׳')
  })
})

describe('checkRange', () => {
  it('בלי דפים = המסכת כולה', () => {
    expect(checkRange('berachot')).toMatchObject({ ok: true, from: 2, to: 64 })
  })
  it('דף מחוץ למסכת נדחה', () => {
    expect(checkRange('berachot', 1, 10).ok).toBe(false)
    expect(checkRange('berachot', 30, 70)).toMatchObject({ ok: false, error: 'במסכת ברכות יש דפים 2 עד 64 בלבד' })
    expect(checkRange('kinnim', 2, 5).ok).toBe(false)
  })
  it('דף בודד, מסכת לא מוכרת, סדר הפוך', () => {
    expect(checkRange('shabbat', '15')).toMatchObject({ ok: true, from: 15, to: 15 })
    expect(checkRange('xxx').ok).toBe(false)
    expect(checkRange('shabbat', 20, 10).ok).toBe(false)
    expect(checkRange('shabbat', 'א', 10).ok).toBe(false)
  })
})

describe('טווחים', () => {
  const tr = { firstDaf: 2, lastDaf: 64 }
  it('איחוד', () => {
    expect(mergeRanges([{ from: 10, to: 20 }, { from: 2, to: 5 }, { from: 21, to: 22 }, { from: 15, to: 30 }]))
      .toEqual([{ from: 2, to: 5 }, { from: 10, to: 30 }])
  })
  it('דפים פנויים', () => {
    expect(freeSegments(tr, [])).toEqual([{ from: 2, to: 64 }])
    expect(freeSegments(tr, [{ from: 2, to: 10 }, { from: 30, to: 64 }])).toEqual([{ from: 11, to: 29 }])
    expect(freeSegments(tr, [{ from: 2, to: 64 }])).toEqual([])
  })
  it('פנוי / תפוס וספירה', () => {
    expect(isRangeFree({ from: 11, to: 29 }, [{ from: 2, to: 10 }, { from: 30, to: 64 }])).toBe(true)
    expect(isRangeFree({ from: 10, to: 12 }, [{ from: 2, to: 10 }])).toBe(false)
    expect(takenCount(tr, [{ from: 2, to: 10 }, { from: 5, to: 12 }])).toBe(11)
  })
})

describe('currentCycle', () => {
  it('כסלו תשפ"ז → כ"ה תשרי תשפ"ח', () => {
    expect(currentCycle(new Date(2026, 11, 16))).toMatchObject({ hebrewYear: 5788, label: 'תשפ״ח' })
  })
  it('ביום היארצייט עצמו — עדיין אותו מחזור, ולמחרת הבא', () => {
    const c = currentCycle(new Date(2026, 11, 16))
    const [y, m, d] = c.yahrzeitIso.split('-').map(Number)
    expect(currentCycle(new Date(y, m - 1, d)).hebrewYear).toBe(5788)
    expect(currentCycle(new Date(y, m - 1, d + 1)).hebrewYear).toBe(5789)
  })
})
