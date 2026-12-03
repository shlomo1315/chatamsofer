// הצעות מיזוג בין אחים לפי דמיון שם — המקרה האמיתי מילדי רבי אביגדור בוימגרטן (03.12).
import { describe, expect, it } from 'vitest'
import { clusterSimilarKids, cleanNameSuggestions, describeCluster, nameMatcher, nameSkeleton } from './lineageKidClusters'
import { pairKey } from './lineageDupGroups'

const PARENT = 'רבי אביגדור בוימגרטן'
const kids = [
  { id: 'a', name: 'רבי מאיר ישעיהו ורשנר-בן חורג', status: 'pending' },
  { id: 'b', name: 'רבי הר מאיר ישעיה ומרת רשנר בן חורג', status: 'pending' },
  { id: 'c', name: 'רבי בנו חורגו הרב מאיר ישעיה וורעשנער', status: 'pending' },
  { id: 'd', name: 'רבי מאיר ורשנר בנו החורג של הרב אביגדור בוימגרטן ומרת רחל ורשנר', status: 'pending' },
  { id: 'e', name: "רבי מאיר ורשנר - בנו החורג של ר' אביגדור", status: 'pending' },
  { id: 'f', name: 'רבי בנימין יחיאל ומרת ברוריה (גוסטל) פוזן לבית ורשנר -בת חורגת של רבי אביגדור בוימגרטן', status: 'pending' },
  { id: 'g', name: 'רבי עקיבא אהרן היילפרין', status: 'pending' },
]

describe('clusterSimilarKids', () => {
  it('מאחד את חמשת הכתיבים של מאיר ורשנר, ומשאיר את השאר בחוץ', () => {
    const out = clusterSimilarKids(kids, PARENT)
    expect(out).toHaveLength(1)
    expect([...out[0].ids].sort()).toEqual(['a', 'b', 'c', 'd', 'e'])
  })

  it('שם ההורה שנכתב בתוך השם אינו נחשב', () => {
    expect(nameSkeleton(kids[3].name, PARENT).has('במגרטנ')).toBe(false)
  })

  it('אחים עם אותו שם משפחה בלבד אינם מוצעים', () => {
    const out = clusterSimilarKids([
      { id: '1', name: 'רבי משה כהן', status: 'pending' },
      { id: '2', name: 'רבי אהרן כהן', status: 'pending' },
    ], PARENT)
    expect(out).toHaveLength(0)
  })

  it('זוג שהוכרע "לא אותו אדם" לא מוצע', () => {
    const out = clusterSimilarKids(kids.slice(0, 2), PARENT, new Set([pairKey('a', 'b')]))
    expect(out).toHaveLength(0)
  })

  it('צומת שנדחה נכלל — הוא לעתים העותק הכפול', () => {
    const out = clusterSimilarKids([kids[0], { ...kids[1], status: 'rejected' }], PARENT)
    expect(out).toHaveLength(1)
  })

  it('קבוצה מהכלל המחמיר מצטרפת גם בלי דמיון שלד', () => {
    const out = clusterSimilarKids([kids[5], kids[6]], PARENT, new Set(), [['f', 'g']])
    expect([...out[0].ids].sort()).toEqual(['f', 'g'])
  })

  it('קורניצר/קורניצער (ע) ו-ישעיהו/ישעיה מזוהים כאותו אדם', () => {
    const out = clusterSimilarKids([
      { id: '1', name: 'רבי עקיבא ומרת רייזל קורניצר', status: 'pending' },
      { id: '2', name: 'רבי עקיבא קורניצער', status: 'pending' },
      { id: '3', name: 'רבי יואל וחוה סופר', status: 'pending' },
    ], 'רבי שמעון סופר')
    expect(out.map(c => [...c.ids].sort())).toEqual([['1', '2']])
  })
})

describe('describeCluster', () => {
  it('נימוק לפי השם הפרטי ושם המשפחה, בכתיב הנפוץ', () => {
    const r = describeCluster(kids.slice(0, 5).map(k => k.name), PARENT)
    expect(r.reason).toBe('אותו שם פרטי (מאיר) ואותו שם משפחה (ורשנר)')
    expect(r.high).toBe(true)
  })

  it('שתי רשומות עם שם פרטי ומשפחה בלבד — דמיון בינוני', () => {
    const r = describeCluster(['רבי עקיבא קורניצר', 'רבי עקיבא קורניצער'], 'רבי שמעון סופר')
    expect(r).toEqual({ high: false, reason: 'אותו שם פרטי (עקיבא) ואותו שם משפחה (קורניצר)' })
  })

  it('גם שם האישה משותף — דמיון גבוה', () => {
    expect(describeCluster(['רבי עקיבא ומרת רייזל קורניצר', 'רבי עקיבא ורייזל קורניצער']).high).toBe(true)
  })
})

describe('nameMatcher', () => {
  it('מוצא כתיב אחר', () => {
    expect(nameMatcher('קורניצער')('רבי עקיבא קורניצר')).toBe(true)
    expect(nameMatcher('ישעיהו ורשנר')('רבי הר מאיר ישעיה ומרת רשנר בן חורג')).toBe(true)
    expect(nameMatcher('וורעשנער')('רבי מאיר ורשנר')).toBe(true)
  })

  it('תחילת מילה בזמן הקלדה, ולא מילה שאינה בשם', () => {
    expect(nameMatcher('עקיבא קורני')('רבי עקיבא קורניצר')).toBe(true)
    expect(nameMatcher('משה קורניצר')('רבי עקיבא קורניצר')).toBe(false)
  })

  it('חיפוש קצר מדי לא מחזיר כלום', () => {
    expect(nameMatcher('ק')('רבי עקיבא קורניצר')).toBe(false)
  })
})

describe('cleanNameSuggestions', () => {
  it('בלי תארים כפולים, שם האישה ו"בנו החורג"', () => {
    expect(cleanNameSuggestions(kids.slice(0, 4).map(k => k.name)))
      .toEqual(['רבי מאיר ישעיהו ורשנר', 'רבי מאיר ישעיה', 'רבי מאיר ורשנר'])
  })

  it('לא מציע שם שכבר קיים כמו שהוא', () => {
    expect(cleanNameSuggestions(['רבי מאיר ורשנר', 'רבי מאיר ורשנר - בנו החורג'])).toEqual([])
  })
})
