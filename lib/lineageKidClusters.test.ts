// הצעות מיזוג בין אחים לפי דמיון שם — המקרה האמיתי מילדי רבי אביגדור בוימגרטן (03.12).
import { describe, expect, it } from 'vitest'
import { clusterSimilarKids, nameSkeleton } from './lineageKidClusters'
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
})
