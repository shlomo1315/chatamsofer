import { describe, it, expect } from 'vitest'
import { aidLineageNames, loadAidLineage } from './aidLineage'

describe('סדר הדורות במכתב לגורם המאשר', () => {
  it('דור 1 תמיד "החתם סופר"', () => {
    expect(aidLineageNames(['מרן החתם סופר זי"ע', 'רבי אברהם שמואל בנימין', 'רבי משה']))
      .toEqual(['החתם סופר', 'רבי אברהם שמואל בנימין', 'רבי משה'])
  })
  it('שרשרת שלא מתחילה בחתם סופר — הוא נוסף בראשה', () => {
    expect(aidLineageNames(['רבי אברהם שמואל בנימין'])).toEqual(['החתם סופר', 'רבי אברהם שמואל בנימין'])
  })
  it('ריק או רק החתם סופר — אין רשימה', () => {
    expect(aidLineageNames([])).toEqual([])
    expect(aidLineageNames(['החת"ס'])).toEqual([])
    expect(aidLineageNames(['  ', ''])).toEqual([])
  })
  it('מהכרטיס: השרשרת השמורה ממוינת לפי דור, בתוספת דורות ידניים', async () => {
    const out = await loadAidLineage({
      lineage_chain: [{ generation: 2, name: 'רבי אברהם שמואל בנימין' }, { generation: 1, name: 'החתם סופר' }],
      lineage_manual: ['רבי יוסף כהן'],
    })
    expect(out).toEqual(['החתם סופר', 'רבי אברהם שמואל בנימין', 'רבי יוסף כהן'])
  })
  it('בלי כרטיס — ריק', async () => {
    expect(await loadAidLineage(null)).toEqual([])
  })
})
