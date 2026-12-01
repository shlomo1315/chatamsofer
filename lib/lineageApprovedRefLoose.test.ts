import { describe, it, expect } from 'vitest'
import { buildApprovedRefTree } from './lineageApprovedRef'
import { sameNameLoose } from './lineageRefAlign'
import { earlyOk } from './lineageChainSave'

// ענף הכתב סופר → רבי יעקב עקיבא ומלכה סופר, כמו בקובץ המאושר (ברונר, 1.12).
const refs = [
  { key: 'r1', name: 'החתם סופר', generation: 1, parent_key: null },
  { key: 'r2', name: 'רבי אברהם שמואל בנימין בעל הכתב סופר', generation: 2, parent_key: 'r1' },
  { key: 'r3', name: 'רבי יעקב עקיבא ומלכה סופר', generation: 3, parent_key: 'r2' },
  { key: 'r4a', name: 'רבי אברהם שרייבר', generation: 4, parent_key: 'r3' },
  { key: 'r4b', name: 'רבי שלמה וריקל סופר שרייבר', generation: 4, parent_key: 'r3' },
  { key: 'r5a', name: 'רבי אברהם סופר שרייבר', generation: 5, parent_key: 'r4b' },
  { key: 'r5b', name: 'רבי משה סופר שרייבר', generation: 5, parent_key: 'r4b' },
  { key: 'r5c', name: 'רבי משה קורניצר', generation: 5, parent_key: 'r4b' },
  { key: 'r5d', name: 'רבי אברהם סופר שרייבר', generation: 5, parent_key: 'r4a' },
]
const tree = buildApprovedRefTree(refs)

describe('התאמה מרחיבה בין ילדי אותו הורה', () => {
  it('דור 5 "רבי אברהם שרייבר" מתאים ל"רבי אברהם סופר שרייבר" תחת האב הנכון', () => {
    expect(tree('רבי אברהם שרייבר', 5, 'רבי שלמה שרייבר')).toBe(true)
  })

  it('תחת הורה אחר שבו אין אחים כאלה — לא מתאים', () => {
    expect(tree('רבי אברהם שרייבר', 5, 'רבי יעקב עקיבא ומלכה סופר')).toBe(false)
  })

  it('שם שונה לגמרי תחת אותו הורה — לא מתאים', () => {
    expect(tree('רבי יוסף שרייבר', 5, 'רבי שלמה שרייבר')).toBe(false)
  })

  it('שם משפחה אחר לא מתמזג ("משה סופר" מול "משה קורניצר" נשארים נפרדים)', () => {
    expect(tree('רבי משה סופר', 5, 'רבי שלמה שרייבר')).toBe(false)
  })

  it('כשכמה אחים מתאימים — לא מנחשים', () => {
    const t = buildApprovedRefTree([
      ...refs.filter(r => r.key !== 'r5d'),
      { key: 'x', name: 'רבי אברהם יוסף שרייבר', generation: 5, parent_key: 'r4b' },
    ])
    expect(t('רבי אברהם שרייבר', 5, 'רבי שלמה שרייבר')).toBe(false)
  })

  it('התאמה מדויקת תחת הורה אחר אינה משתחררת בזכות ההתאמה המרחיבה', () => {
    expect(tree('רבי אברהם סופר שרייבר', 5, 'רבי אברהם שרייבר')).toBe(true)
    expect(tree('רבי אברהם סופר שרייבר', 5, 'רבי שמעון סופר')).toBe(false)
  })
})

describe('sameNameLoose', () => {
  it('מילה עודפת אחת בשם הבעל', () => {
    expect(sameNameLoose('רבי אברהם שרייבר', 'רבי אברהם סופר שרייבר')).toBe(true)
  })
  it('שתי מילים עודפות או שם משפחה שונה — לא', () => {
    expect(sameNameLoose('רבי אברהם שרייבר', 'רבי אברהם יוסף סופר שרייבר')).toBe(false)
    expect(sameNameLoose('רבי אברהם שרייבר', 'רבי אברהם סופר גרוס')).toBe(false)
  })
})

describe('תיקון מהקישור של ברונר (8488763@gmail.com)', () => {
  const step = (generation: number, name: string, relation: 'son' | 'son_in_law' | null = 'son') => ({ generation, name, relation })
  const chain = [
    step(1, 'החתם סופר', null),
    step(2, 'רבי אברהם שמואל בנימין בעל הכתב סופר'),
    step(3, 'רבי יעקב עקיבא ומלכה סופר', 'son_in_law'),
    step(4, 'רבי שלמה שרייבר'),
    step(5, 'רבי אברהם שרייבר'),
    step(6, 'רבי אליעזר דוד ומרת מלכה ברונר'),
    step(7, 'רבי יהושע עוזר ומרת רבקה יראת ברונר'),
  ]
  it('התיקון התקין עובר את השער', () => {
    expect(earlyOk(chain, tree)).toEqual({ ok: true })
  })
  it('ענף שבאמת אינו בקובץ עדיין נכשל', () => {
    const bad = chain.map(c => (c.generation === 4 ? { ...c, name: 'רבי נחום שרייבר' } : c))
    expect(earlyOk(bad, tree)).toEqual({ ok: false, generation: 4 })
  })
})
