import { describe, it, expect } from 'vitest'
import { buildSourceVerify, type SourceTree, type VerifyNode } from './lineageSourceVerify'
import { buildVerifyView, type DecisionRow } from './lineageSourceDecisions'

// שילוב ההכרעות בדוח: "כן" מעביר את המשפחות לתקין; "לא" ו"בירור" מוציאים מהתור בלבד.

const tree: SourceTree = {
  version: 't',
  persons: [
    { id: '1', parent: null, gen: 1, name: 'החתם סופר', spouse: '', sources: [], kidsListed: 2, aliases: [['החתם סופר', 'sure']] },
    { id: '1.1', parent: '1', gen: 2, name: 'הכתב סופר', spouse: '', sources: [], kidsListed: 2, aliases: [['הכתב סופר', 'sure']] },
    { id: '1.1.1', parent: '1.1', gen: 3, name: 'מרת שרל', spouse: '', sources: [], kidsListed: 0, aliases: [['מרת שרל', 'sure']] },
  ],
}
const n = (id: string, name: string, parent_id: string | null, generation: number): VerifyNode => ({ id, name, parent_id, generation, status: 'pending' })
const nodes = [n('r', 'החתם סופר', null, 1), n('k', 'הכתב סופר', 'r', 2), n('s', 'מרת שרל', 'k', 3), n('a', 'רבי אליעזר קליין', 'k', 3), n('b', 'רבי דוד לוי', 'k', 3)]
const bens = ['s', 'a', 'a', 'a', 'b'].map(id => ({ lineage_node_id: id }))
const report = buildSourceVerify(nodes, bens, tree)
const dec = (label: string, decision: DecisionRow['decision']): DecisionRow => ({
  key: report.exceptions.find(e => e.label === label)!.key, parent_person_id: '1.1', label, decision, note: null, families_at_decision: 0, decided_at: '',
})

describe('buildVerifyView', () => {
  it('בלי הכרעות: התור ממוין מהגדול לקטן, והמספרים מסתכמים לסך המשפחות', () => {
    const v = buildVerifyView(report, [])
    expect(v.items.map(i => i.families)).toEqual([3, 1])
    expect(v.totals).toMatchObject({ families: 5, ok: 1, waiting: 4, wrong: 0, inquiry: 0, missing: 0 })
    expect(v.branches[0]).toMatchObject({ total: 5, ok: 1, waiting: 4, openNames: 2 })
    expect(v.top20Families).toBe(4)
  })

  it('"כן" מעביר את המשפחות לתקין; "לא" מוציא מהתור אך לא מתקן', () => {
    const v = buildVerifyView(report, [dec('רבי אליעזר קליין', 'yes'), dec('רבי דוד לוי', 'no')])
    expect(v.open).toHaveLength(0)
    expect(v.totals).toMatchObject({ ok: 4, waiting: 0, wrong: 1, inquiry: 0 })
    expect(v.branches[0]).toMatchObject({ ok: 4, waiting: 0, openNames: 0 })
    const t = v.totals
    expect(t.ok + t.waiting + t.wrong + t.inquiry + t.missing).toBe(t.families)
  })

  it('הכרעה על מפתח שכבר אינו בדוח אינה משנה דבר', () => {
    const v = buildVerifyView(report, [{ ...dec('רבי דוד לוי', 'yes'), key: '9.9|x' }])
    expect(v.totals.waiting).toBe(4)
  })
})
