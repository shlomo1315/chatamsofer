import { describe, it, expect } from 'vitest'
import { planSiblingSweep, bestName, type SweepNode } from './siblingDupSweep'

const n = (id: string, name: string, parent: string | null, gen: number, status = 'pending', relation: string | null = 'son'): SweepNode =>
  ({ id, name, parent_id: parent, generation: gen, status, relation })
const root = n('r', 'החתם סופר', null, 1, 'verified', null)
const p6 = n('p', 'רבי יעקב ומרת שרה כהן', 'r', 6, 'verified')
const run = (nodes: SweepNode[], notDup = new Set<string>(), fam = new Map<string, number>()) => planSiblingSweep([root, p6, ...nodes], notDup, fam)

describe('סריקת כפילויות בין אחים', () => {
  it('שם זהה (רק תואר שונה) → מיזוג, השורד המאושר, השם הארוך', () => {
    const r = run([n('a', 'משה ומרת רחל כהן', 'p', 7), n('b', 'רבי משה ומרת רחל כהן', 'p', 7, 'verified')])
    expect(r.merges).toHaveLength(1)
    expect(r.merges[0].keepId).toBe('b')
    expect(r.merges[0].mergeIds).toEqual(['a'])
    expect(r.merges[0].name).toBe('רבי משה ומרת רחל כהן')
    expect(r.review).toHaveLength(0)
  })
  it('אישה חסרה בצד אחד → לא ממזגים, לרשימה', () => {
    const r = run([n('a', 'רבי משה כהן', 'p', 7), n('b', 'רבי משה ומרת רחל כהן', 'p', 7)])
    expect(r.merges).toHaveLength(0)
    expect(r.review).toHaveLength(1)
    expect(r.review[0].why).toContain('different')
  })
  it('בן מול חתן באותו שם → לרשימה', () => {
    const r = run([n('a', 'רבי משה ומרת רחל כהן', 'p', 7, 'pending', 'son'), n('b', 'רבי משה ומרת רחל כהן', 'p', 7, 'pending', 'son_in_law')])
    expect(r.merges).toHaveLength(0)
    expect(r.review[0].why).toContain('relation')
  })
  it('זהה לצומת שנדחה → לא ממזגים, לרשימה', () => {
    const r = run([n('a', 'רבי משה ומרת רחל כהן', 'p', 7, 'rejected'), n('b', 'רבי משה ומרת רחל כהן', 'p', 7)])
    expect(r.merges).toHaveLength(0)
    expect(r.review[0].why).toContain('rejected')
  })
  it('"לא אותו אדם" שהוכרע → לא ממזגים ולא מציגים', () => {
    const r = run([n('a', 'רבי משה ומרת רחל כהן', 'p', 7), n('b', 'רבי משה ומרת רחל כהן', 'p', 7)], new Set(['a|b']))
    expect(r.merges).toHaveLength(0)
    expect(r.review).toHaveLength(0)
  })
  it('שני מאושרים בדורות 1–5 באותו שם → לרשימה', () => {
    const r = planSiblingSweep([root, n('a', 'רבי משה סופר', 'r', 2, 'verified'), n('b', 'רבי משה סופר', 'r', 2, 'verified')], new Set(), new Map())
    expect(r.merges).toHaveLength(0)
    expect(r.review[0].why).toContain('two-ref')
  })
  it('שורד ממתין: זה עם הכי הרבה משפחות', () => {
    const r = run([n('a', 'רבי משה ומרת רחל כהן', 'p', 7), n('b', 'רבי משה ומרת רחל כהן', 'p', 7)], new Set(), new Map([['b', 3]]))
    expect(r.merges[0].keepId).toBe('b')
  })
  it('קבוצה עם זוג זהה ועוד כתיב שונה: הזוג ממוזג, השאר לרשימה', () => {
    const r = run([n('a', 'רבי משה ומרת רחל כהן', 'p', 7), n('b', 'רבי משה ומרת רחל כהן', 'p', 7), n('c', 'רבי משה ומרת רחל כהנא', 'p', 7)])
    expect(r.merges).toHaveLength(1)
    expect(r.review).toHaveLength(1)
    expect(r.review[0].members).toHaveLength(2)
  })
})

describe('בחירת השם אחרי מיזוג', () => {
  it('בלי שליט"א ובלי שיחיו', () => {
    expect(bestName(['רבי יעקב דוד הרשטיק שליט"א', 'רבי יעקב דוד הרשטיק'], 'רבי יעקב דוד הרשטיק שליט"א')).toBe('רבי יעקב דוד הרשטיק')
    expect(bestName(['רבי אהרן ומרת מרים ברוין', 'רבי אהרן ומרים ברוין שיחיו'], 'רבי אהרן ומרת מרים ברוין')).toBe('רבי אהרן ומרת מרים ברוין')
  })
  it('ו\' תועה בשם הבעל נדחית', () => {
    expect(bestName(['רבי ראובן ויצחק ומרת מלכה רייזל רייז', 'רבי ראובן יצחק ומלכה רייזל רייז'], 'רבי ראובן ויצחק ומרת מלכה רייזל רייז')).toBe('רבי ראובן יצחק ומלכה רייזל רייז')
  })
  it('עדיף "רבי … ומרת …"', () => {
    expect(bestName(['חיים ורינה גודמן', 'רבי חיים ומרת רינה גודמן'], 'חיים ורינה גודמן')).toBe('רבי חיים ומרת רינה גודמן')
    expect(bestName(['רבי משה וגיטל גולדשטיין', 'רבי משה ומרת גיטל גולדשטיין'], 'רבי משה וגיטל גולדשטיין')).toBe('רבי משה ומרת גיטל גולדשטיין')
  })
  it('שם משפחה שמתחיל בו\' אינו נפסל', () => {
    expect(bestName(['רבי ישראל מאיר ומרת רות וינטרניץ', 'רבי ישראל מאיר ורות וינטרניץ'], 'רבי ישראל מאיר ורות וינטרניץ')).toBe('רבי ישראל מאיר ומרת רות וינטרניץ')
  })
})
