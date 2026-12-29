import { describe, it, expect } from 'vitest'
import { buildSourceVerify, decisionKey, SOURCE_TREE, type SourceTree, type VerifyNode } from './lineageSourceVerify'

// אימות מול הספרים: זיהוי מלמעלה למטה, וקביעה לכל משפחה לפי נקודת השבירה.

const tree: SourceTree = {
  version: 't',
  persons: [
    { id: '1', parent: null, gen: 1, name: 'החתם סופר', spouse: '', sources: [], kidsListed: 2, aliases: [['מרן החתם סופר זי"ע', 'sure']] },
    { id: '1.1', parent: '1', gen: 2, name: 'הכתב סופר', spouse: '', sources: [{ book: 'פליטת בית סופריהם', page: '71' }], kidsListed: 2, aliases: [['רבי אברהם שמואל בנימין בעל הכתב סופר', 'sure']] },
    { id: '1.1.1', parent: '1.1', gen: 3, name: 'מרת שרל', spouse: '', sources: [], kidsListed: 0, aliases: [['רבי יעקב יהודה לייב ושרל שטראססער', 'sure'], ['רבי יעקב שטראסר', 'weak']] },
    { id: '1.1.2', parent: '1.1', gen: 3, name: 'מרת רחל', spouse: '', sources: [], kidsListed: 1, aliases: [['רבי רפאל ורחל דויטש', 'sure']] },
    { id: '1.1.2.1', parent: '1.1.2', gen: 4, name: 'משה', spouse: '', sources: [], kidsListed: 0, aliases: [] },
  ],
}
const n = (id: string, name: string, parent_id: string | null, generation: number, status = 'pending'): VerifyNode => ({ id, name, parent_id, generation, status })
const nodes = [
  n('r', 'מרן החתם סופר זי"ע', null, 1, 'verified'),
  n('k', 'רבי אברהם שמואל בנימין בעל הכתב סופר', 'r', 2, 'verified'),
  n('s', 'רבי יעקב יהודה לייב ושרל שטראססער', 'k', 3, 'verified'),
  n('s2', 'רבי יעקב שטראסר', 'k', 3, 'rejected'),
  n('d', 'רבי רפאל ורחל דויטש', 'k', 3),
  n('x', 'רבי אליעזר קליין', 'k', 3),          // אינו ברשימה המלאה של הכתב סופר
  n('x1', 'רבי דוד קליין', 'x', 4),
  n('p', 'רבי שמעון דויטש', 'd', 4),            // הרשימה של מרת רחל חלקית
  n('u', 'רבי נתן וייס', 's', 4),               // מתחת לגבול הספרים
  n('g', 'רבי פלוני גינס', 'r', 2),             // אינו מילדי החתם סופר
  n('o', 'יתום', 'missing', 5),
]
const ben = (lineage_node_id: string | null) => ({ lineage_node_id, eligibility_status: 'pending' })

describe('buildSourceVerify', () => {
  const rep = buildSourceVerify(nodes, [ben('s'), ben('u'), ben('p'), ben('x1'), ben('x1'), ben('g'), ben('o'), ben(null), ben('nope')], tree)

  it('קובע לכל משפחה לפי נקודת השבירה', () => {
    expect(rep.families.byVerdict).toEqual({ full: 1, anchored: 1, partial: 1, exception: 2, gen2: 1, detached: 1, none: 2 })
    expect(rep.families.byAnchorGen).toEqual({ 3: 3, 2: 2, 1: 1 })
  })

  it('חריגה נספרת עם כל המשפחות שמתחתיה, והראיה היא רשימת הילדים שבספר', () => {
    expect(rep.exceptions).toHaveLength(1)
    expect(rep.exceptions[0]).toMatchObject({ label: 'רבי אליעזר קליין', families: 2, nodeIds: ['x'], listedKids: ['מרת שרל', 'מרת רחל'] })
    expect(rep.exceptions[0].parent.source).toBe("פליטת בית סופריהם עמ' 71")
    expect(rep.exceptions[0]).toMatchObject({ key: decisionKey('1.1', 'רבי אליעזר קליין'), branchId: '1.1', path: ['הכתב סופר'] })
    expect(rep.partial[0].path).toEqual(['הכתב סופר', 'מרת רחל'])
    expect(rep.branches).toEqual([expect.objectContaining({ families: 5 })])
    expect(rep.partial.map(p => p.label)).toEqual(['רבי שמעון דויטש'])
    expect(rep.gen2.map(p => p.label)).toEqual(['רבי פלוני גינס'])
  })

  it('צומת שנדחה ומופיע בספר מסומן, עם ציון שיש לו תאום מאושר', () => {
    expect(rep.rejectedInBooks).toEqual([expect.objectContaining({ nodeId: 's2', verifiedTwin: true, level: 'weak' })])
    expect(rep.weak.map(w => w.label)).toEqual(['רבי יעקב שטראסר'])
  })

  it('אדם בספר שאין לו צומת מאושר עולה להוספה; בלי צומת בכלל נספר בנפרד', () => {
    expect(rep.toAdd.map(a => a.person.id)).toEqual(['1.1.2'])
    expect(rep.inBooksNoNode).toBe(1)
  })

  it('אינו מזהה שם מחוץ להורה שלו', () => {
    const moved = buildSourceVerify([nodes[0], n('g', 'רבי פלוני גינס', 'r', 2), n('s', 'רבי יעקב יהודה לייב ושרל שטראססער', 'g', 3)], [ben('s')], tree)
    expect(moved.nodes.matched).toBe(1)
    expect(moved.families.byVerdict.gen2).toBe(1)
  })
})

describe('עץ המקור שבקובץ', () => {
  it('שלם: שורש אחד, לכל אדם הורה קיים ודור עוקב', () => {
    const by = new Map(SOURCE_TREE.persons.map(p => [p.id, p]))
    expect(by.size).toBe(SOURCE_TREE.persons.length)
    expect(SOURCE_TREE.persons.filter(p => !p.parent)).toHaveLength(1)
    for (const p of SOURCE_TREE.persons) {
      if (!p.parent) continue
      expect(by.get(p.parent)?.gen).toBe(p.gen - 1)
    }
    expect(SOURCE_TREE.persons.filter(p => p.gen === 2)).toHaveLength(11)
  })
})
