import { describe, it, expect } from 'vitest'
import { findRootNode, traceFamily } from './lineageFamilyTrace'
import { buildSourceVerify, decisionKey, type SourceTree, type VerifyNode } from './lineageSourceVerify'
import type { Decision } from './lineageSourceDecisions'

// בדיקת משפחה בודדת: תשובה אחת למשפחה, וסולם דורות שמסביר אותה.

const tree: SourceTree = {
  version: 't',
  persons: [
    { id: '1', parent: null, gen: 1, name: 'החתם סופר', spouse: '', sources: [], kidsListed: 2, aliases: [['החתם סופר', 'sure']] },
    { id: '1.1', parent: '1', gen: 2, name: 'הכתב סופר', spouse: '', sources: [{ book: 'פליטת בית סופריהם', page: '71' }], kidsListed: 2, aliases: [['הכתב סופר', 'sure']] },
    { id: '1.1.1', parent: '1.1', gen: 3, name: 'מרת שרל', spouse: '', sources: [], kidsListed: 0, aliases: [['מרת שרל', 'sure']] },
    { id: '1.1.2', parent: '1.1', gen: 3, name: 'מרת רחל', spouse: '', sources: [], kidsListed: 1, aliases: [['מרת רחל', 'weak']] },
    { id: '1.1.2.1', parent: '1.1.2', gen: 4, name: 'משה', spouse: '', sources: [], kidsListed: 0, aliases: [] },
  ],
}
const n = (id: string, name: string, parent_id: string | null, generation: number): VerifyNode => ({ id, name, parent_id, generation, status: 'pending' })
const nodes = [
  n('r', 'החתם סופר', null, 1), n('k', 'הכתב סופר', 'r', 2),
  n('s', 'מרת שרל', 'k', 3), n('s1', 'רבי נתן וייס', 's', 4), n('s2', 'רבי דוד וייס', 's1', 5),
  n('d', 'מרת רחל', 'k', 3), n('d1', 'רבי שמעון דויטש', 'd', 4),
  n('x', 'רבי אליעזר קליין', 'k', 3), n('x1', 'רבי דוד קליין', 'x', 4),
  n('g', 'רבי פלוני', 'r', 2), n('o', 'יתום', 'missing', 4),
]
const byId = new Map(nodes.map(x => [x.id, x]))
const root = findRootNode(nodes)!.id
const t = (id: string | null, dec: [string, Decision][] = []) => traceFamily(id, byId, root, new Map(dec), tree)

describe('traceFamily', () => {
  it('כל הדורות בספר → כן', () => {
    const r = t('s')
    expect(r.answer).toBe('yes')
    expect(r.rungs.map(x => x.state)).toEqual(['book', 'book', 'book'])
    expect(r.anchor?.name).toBe('מרת שרל')
  })

  it('הספר אינו מפרט את ילדי ההורה → מעוגן, והדורות שמתחת מסומנים', () => {
    const r = t('s2')
    expect(r.answer).toBe('anchored')
    expect(r.rungs.map(x => x.state)).toEqual(['book', 'book', 'book', 'beyond', 'below'])
  })

  it('רשימה מלאה והשם אינו בה → מחכה להכרעה, עם הראיה ומפתח ההכרעה', () => {
    const r = t('x1')
    expect(r.answer).toBe('open')
    expect(r.rungs[2]).toMatchObject({ state: 'not_listed', listedKids: ['מרת שרל', 'מרת רחל'], decisionKey: decisionKey('1.1', 'רבי אליעזר קליין') })
  })

  it('ההכרעה השמורה קובעת את התשובה', () => {
    const key = decisionKey('1.1', 'רבי אליעזר קליין')
    expect(t('x1', [[key, 'yes']]).answer).toBe('yes_decided')
    expect(t('x1', [[key, 'no']]).answer).toBe('wrong')
    expect(t('x1', [[key, 'later']]).answer).toBe('inquiry')
  })

  it('רשימה חלקית → מחכה להכרעה; זיהוי שם לא ודאי מסומן', () => {
    const r = t('d1')
    expect(r.answer).toBe('open')
    expect(r.rungs[3].state).toBe('partial')
    expect(r.hasWeakMatch).toBe(true)
  })

  it('דור 2 שאינו מילדי החתם סופר, צומת מנותק, ובלי שיוך', () => {
    expect(t('g').answer).toBe('not_child')
    expect(t('o').answer).toBe('no_chain')
    expect(t(null).answer).toBe('no_chain')
    expect(t('nope').answer).toBe('no_chain')
  })

  it('מסכים עם הדוח הכולל על אותו עץ', () => {
    const ids = ['s', 's2', 'd1', 'x1', 'g', 'o']
    const rep = buildSourceVerify(nodes, ids.map(id => ({ lineage_node_id: id })), tree)
    const count = (as: string[]) => ids.filter(id => as.includes(t(id).answer)).length
    expect(count(['yes'])).toBe(rep.families.byVerdict.full)
    expect(count(['anchored'])).toBe(rep.families.byVerdict.anchored)
    expect(count(['open'])).toBe(rep.families.byVerdict.exception + rep.families.byVerdict.partial)
    expect(count(['not_child'])).toBe(rep.families.byVerdict.gen2)
    expect(count(['no_chain'])).toBe(rep.families.byVerdict.detached + rep.families.byVerdict.none)
  })
})
