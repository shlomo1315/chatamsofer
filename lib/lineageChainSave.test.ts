import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { saveChainByStaff, saveChainFromLink, earlyOk, mismatchReason, type SaveDeps } from './lineageChainSave'
import { familyEarlyEditReason } from './familyLineageEdit'
import { tooFewReason } from './minGenerations'
import { ROOT_NAME, type ChainStep } from './lineageChainEdit'

type Node = { id: string; parent_id: string | null; generation: number; name: string; relation?: string | null }

const TREE: Node[] = [
  { id: 'r', parent_id: null, generation: 1, name: 'מרן' },
  { id: 'n2', parent_id: 'r', generation: 2, name: 'א', relation: 'son' },
  { id: 'n3', parent_id: 'n2', generation: 3, name: 'ב', relation: 'son' },
  { id: 'n4', parent_id: 'n3', generation: 4, name: 'ג', relation: 'son' },
  { id: 'n5', parent_id: 'n4', generation: 5, name: 'ד', relation: 'son' },
  { id: 'n6', parent_id: 'n5', generation: 6, name: 'ה', relation: 'son' },
]

const chain = (...names: string[]): ChainStep[] => [
  { generation: 1, name: ROOT_NAME, relation: null },
  ...names.map((name, i) => ({ generation: i + 2, name, relation: 'son' as const })),
]

function fakeDb(ben: Record<string, unknown> | null) {
  const updates: { table: string; row: Record<string, unknown>; id: unknown }[] = []
  const inserts: { table: string; row: Record<string, unknown> }[] = []
  const db = {
    from(table: string) {
      return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: ben }) }) }),
        update: (row: Record<string, unknown>) => ({ eq: async (_c: string, id: unknown) => { updates.push({ table, row, id }); return { error: null } } }),
        insert: async (row: Record<string, unknown>) => { inserts.push({ table, row }); return { error: null } },
      }
    },
  }
  return { db: db as unknown as SupabaseClient, updates, inserts }
}

function deps(tree: Node[], movedTo: string | null, opts: { throws?: string } = {}): SaveDeps & { applyChain: ReturnType<typeof vi.fn> } {
  return {
    applyChain: vi.fn(async () => {
      if (opts.throws) throw new Error(opts.throws)
      return { createdNodes: 0, movedTo }
    }),
    loadNodes: async () => tree.map(n => ({ ...n })),
    logActivity: vi.fn(async () => {}),
    invalidate: vi.fn(),
  }
}

const BEN = { id: 'b1', lineage_chain: [{ generation: 2, name: 'ישן' }], lineage_chain_before_fix: null, lineage_node_id: 'old', eligibility_status: 'pending' }
const approvedAll = () => true

describe('saveChainByStaff — מזכירות ומנהל', () => {
  it('החלפת כל הסדר: עובר דרך העץ, מגבה את הישן, מאפס דורות ידניים, הסטטוס לא משתנה', async () => {
    const { db, updates } = fakeDb({ ...BEN, eligibility_status: 'approved' })
    const d = deps(TREE, 'n4')
    const res = await saveChainByStaff(db, d, 'b1', chain('א', 'ב', 'ג'), 'u1')
    expect(res).toMatchObject({ ok: true, applied: true })
    expect(d.applyChain).toHaveBeenCalledWith(db, 'b1', chain('א', 'ב', 'ג'))
    const benUpd = updates.find(u => u.table === 'beneficiaries')!
    expect(benUpd.row.lineage_chain_before_fix).toEqual(BEN.lineage_chain)
    expect(benUpd.row.lineage_manual).toEqual([])
    expect(benUpd.row.lineage_chain).toEqual([
      { generation: 1, name: 'מרן', relation: null },
      { generation: 2, name: 'א', relation: 'son' },
      { generation: 3, name: 'ב', relation: 'son' },
      { generation: 4, name: 'ג', relation: 'son' },
    ])
    expect(updates.some(u => 'eligibility_status' in u.row)).toBe(false)
    expect(d.invalidate).toHaveBeenCalled()
    expect(d.logActivity).toHaveBeenCalledWith(db, expect.objectContaining({ action: 'lineage_chain_edited', userId: 'u1' }))
  })

  it('סימון חתן בדור קיים מתעדכן בעץ (עם הרשאת עריכת עץ)', async () => {
    const { db, updates } = fakeDb(BEN)
    const c = chain('א', 'ב')
    c[2].relation = 'son_in_law'
    await saveChainByStaff(db, deps(TREE, 'n3'), 'b1', c, 'u1')
    expect(updates).toContainEqual({ table: 'lineage_nodes', row: { relation: 'son_in_law' }, id: 'n3' })
  })

  it('בלי הרשאת עריכת עץ — צומת קיים לא משתנה', async () => {
    const { db, updates } = fakeDb(BEN)
    const c = chain('א', 'ב')
    c[2].relation = 'son_in_law'
    await saveChainByStaff(db, deps(TREE, 'n3'), 'b1', c, 'u1', { canEditTree: false })
    expect(updates.some(u => u.table === 'lineage_nodes')).toBe(false)
  })

  it('גיבוי קיים לא נדרס בעריכה שנייה', async () => {
    const { db, updates } = fakeDb({ ...BEN, lineage_chain_before_fix: [{ generation: 2, name: 'מקורי' }] })
    await saveChainByStaff(db, deps(TREE, 'n3'), 'b1', chain('א', 'ב'), 'u1')
    expect(updates.find(u => u.table === 'beneficiaries')!.row).not.toHaveProperty('lineage_chain_before_fix')
  })

  it('משפחה לא משויכת לעץ — נשמר ומשויך', async () => {
    const { db } = fakeDb({ ...BEN, lineage_node_id: null, lineage_chain: null })
    const res = await saveChainByStaff(db, deps(TREE, 'n6'), 'b1', chain('א', 'ב', 'ג', 'ד', 'ה'), 'u1')
    expect(res).toMatchObject({ ok: true, applied: true })
  })

  it('מצב מעורפל — שגיאה ברורה ובלי כתיבה לכרטסת', async () => {
    const { db, updates } = fakeDb(BEN)
    const res = await saveChainByStaff(db, deps(TREE, null, { throws: 'בדור 3 קיימים 2 צמתים' }), 'b1', chain('א', 'ב'), 'u1')
    expect(res).toEqual({ ok: false, error: 'בדור 3 קיימים 2 צמתים' })
    expect(updates).toHaveLength(0)
  })

  it('כרטסת שלא קיימת', async () => {
    const { db } = fakeDb(null)
    expect(await saveChainByStaff(db, deps(TREE, null), 'x', chain('א'), 'u1')).toEqual({ ok: false, error: 'הכרטסת לא נמצאה' })
  })
})

describe('saveChainFromLink — קישור התיקון', () => {
  const inv = { token: 't1', root_node_id: 'r', recipient_name: 'חיה', beneficiary_id: 'b1' }

  // 🔴 15.12: סימון בן/חתן אחר בדור 3 = נגיעה בחמשת הדורות הראשונים → בדיקה מעמיקה
  it('בן/חתן אחר בדור 3 — מוחל מיד, הסימון לא נדרס ונכנס לתור, והמשפחה עוברת לבדיקה מעמיקה', async () => {
    const { db, updates, inserts } = fakeDb({ ...BEN, lineage_chain: chain('א', 'ב', 'ג', 'ד', 'ה') })
    const c = chain('א', 'ב', 'ג', 'ד', 'ה', 'ו')
    c[2].relation = 'son_in_law'
    const tree7: Node[] = [...TREE, { id: 'n7', parent_id: 'n6', generation: 7, name: 'ו', relation: 'son' }]
    const res = await saveChainFromLink(db, deps(tree7, 'n7'), inv, c, approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true, status: 'deep_review' })
    expect(updates.some(u => u.table === 'lineage_nodes')).toBe(false)
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'deep_review', deep_review_reason: familyEarlyEditReason(3) }, id: 'b1' })
    expect(inserts).toHaveLength(1)
    expect(inserts[0].table).toBe('lineage_review_suggestions')
    expect(String(inserts[0].row.payload && (inserts[0].row.payload as { text: string }).text)).toContain('דור 3: ב: חתן (בעץ: בן)')
  })

  // הבאג של גולדשטיין (25.11): בן/חתן חסר בשני דורות, המשפחה סימנה ושמרה,
  // ובכניסה חוזרת הסימון לא היה. עכשיו הסימון נכתב לצומת ונשמר בשרשרת.
  it('בן/חתן חסר בשני דורות — נכתב לצמתים ונשמר בשרשרת, בלי תור', async () => {
    const tree = TREE.map(n => (n.id === 'n3' || n.id === 'n5' ? { ...n, relation: null } : n))
    const { db, updates, inserts } = fakeDb(BEN)
    const c = chain('א', 'ב', 'ג', 'ד', 'ה')
    c[2].relation = 'son_in_law'
    c[4].relation = 'son'
    const res = await saveChainFromLink(db, deps(tree, 'n6'), inv, c, approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true })
    expect(updates).toContainEqual({ table: 'lineage_nodes', row: { relation: 'son_in_law' }, id: 'n3' })
    expect(updates).toContainEqual({ table: 'lineage_nodes', row: { relation: 'son' }, id: 'n5' })
    const saved = updates.find(u => u.table === 'beneficiaries' && 'lineage_chain' in u.row)!.row.lineage_chain as { generation: number; relation: string | null }[]
    expect(saved.find(s => s.generation === 3)!.relation).toBe('son_in_law')
    expect(saved.find(s => s.generation === 5)!.relation).toBe('son')
    expect(inserts).toHaveLength(0)
  })

  it('הדור של המשפחה עצמה — בן/חתן מתעדכן גם כשכבר היה סימון', async () => {
    const { db, updates, inserts } = fakeDb(BEN)
    const c = chain('א', 'ב', 'ג', 'ד', 'ה')
    c[5].relation = 'son_in_law'
    await saveChainFromLink(db, deps(TREE, 'n6'), inv, c, approvedAll)
    expect(updates).toContainEqual({ table: 'lineage_nodes', row: { relation: 'son_in_law' }, id: 'n6' })
    expect(inserts).toHaveLength(0)
  })

  describe('תואר סותר בדור שבסוף המסלול', () => {
    // n3 הוא "son" בעץ והמשפחה מסמנת "חתן" בדור 3 (האינדקס 2 בשרשרת)
    const conflictChain = () => { const c = chain('א', 'ב', 'ג', 'ד', 'ה'); c[2].relation = 'son_in_law'; return c }

    it('הצומת שייך למשפחה הזו בלבד — התואר נכתב ואין הערה בתור', async () => {
      const { db, updates, inserts } = fakeDb(BEN)
      const d = { ...deps(TREE, 'n6'), otherFamiliesAt: vi.fn(async () => false) }
      await saveChainFromLink(db, d, inv, conflictChain(), approvedAll)
      expect(updates).toContainEqual({ table: 'lineage_nodes', row: { relation: 'son_in_law' }, id: 'n3' })
      expect(inserts).toHaveLength(0)
    })

    it('כרטסת אחרת משויכת לצומת — התואר לא נדרס ונכנס לתור', async () => {
      const { db, updates, inserts } = fakeDb(BEN)
      const d = { ...deps(TREE, 'n6'), otherFamiliesAt: vi.fn(async () => true) }
      await saveChainFromLink(db, d, inv, conflictChain(), approvedAll)
      expect(updates.some(u => u.table === 'lineage_nodes' && u.id === 'n3')).toBe(false)
      expect(inserts).toHaveLength(1)
    })

    it('ענף צד בצומת (אח) — נחשב משותף, לא נדרס', async () => {
      const { db, updates, inserts } = fakeDb(BEN)
      const tree = [...TREE, { id: 'x', parent_id: 'n3', generation: 4, name: 'אח', relation: 'son' }]
      const d = { ...deps(tree, 'n6'), otherFamiliesAt: vi.fn(async () => false) }
      await saveChainFromLink(db, d, inv, conflictChain(), approvedAll)
      expect(updates.some(u => u.table === 'lineage_nodes' && u.id === 'n3')).toBe(false)
      expect(inserts).toHaveLength(1)
    })
  })

  // 🔴 15.12 (שלמה): "ברגע שאישרנו משפחה — אין לה אפשרות לערוך". לא נשמר כלום, גם לא בקשה.
  it('משפחה מאושרת — נעול: שום דבר לא נשמר, לא בעץ ולא בתור', async () => {
    const { db, updates, inserts } = fakeDb({ ...BEN, eligibility_status: 'approved' })
    const d = deps(TREE, 'n6')
    const res = await saveChainFromLink(db, d, inv, chain('א', 'ב', 'ג', 'ד', 'ה'), approvedAll)
    expect(res).toMatchObject({ ok: false, locked: true })
    expect(d.applyChain).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
    expect(inserts).toHaveLength(0)
  })

  it('נדחתה מסיבה אחרת — נעול; נדחתה רק כי חסרים דורות — רשאית להשלים', async () => {
    const a = fakeDb({ ...BEN, eligibility_status: 'rejected', deep_review_reason: 'אין ייחוס' })
    expect(await saveChainFromLink(a.db, deps(TREE, 'n6'), inv, chain('א', 'ב', 'ג', 'ד', 'ה'), approvedAll)).toMatchObject({ ok: false, locked: true })
    const b = fakeDb({ ...BEN, eligibility_status: 'rejected', deep_review_reason: tooFewReason(5) })
    expect(await saveChainFromLink(b.db, deps(TREE, 'n6'), inv, chain('א', 'ב', 'ג', 'ד', 'ה'), approvedAll)).toMatchObject({ ok: true, applied: true })
  })

  it('מנהל שמחיל תיקון של המשפחה (בדוק שוב) — לא נעול, וכלל חמשת הדורות לא חל', async () => {
    const { db, updates } = fakeDb({ ...BEN, eligibility_status: 'deep_review', deep_review_reason: 'דור 2–5 אינו בקובץ המאושר (דור 3)' })
    const res = await saveChainFromLink(db, { ...deps(TREE, 'n6'), gate: vi.fn(async () => ({ deep: false, finding: null, unknown: false, reason: null })) }, inv, chain('א', 'ב', 'ג', 'ד', 'ה'), approvedAll, { staffReviewed: true })
    expect(res).toMatchObject({ ok: true, applied: true, status: 'pending' })
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'pending', deep_review_reason: null }, id: 'b1' })
  })

  it('בבדיקה מעמיקה, תיקון שלא תואם לקובץ המאושר — נכנס מיד, בלי בקשה נפרדת, ונשאר בבדיקה מעמיקה', async () => {
    const { db, updates, inserts } = fakeDb({ ...BEN, eligibility_status: 'deep_review', deep_review_reason: 'דור 3 חריג' })
    const d = { ...deps(TREE, 'n6'), gate: vi.fn(async () => ({ deep: true, reason: 'דור 2–5 אינו בקובץ המאושר (דור 3: שגוי)' })) }
    const res = await saveChainFromLink(db, d, inv, chain('א', 'שגוי', 'ג', 'ד', 'ה'), (n) => n !== 'שגוי')
    expect(res).toMatchObject({ ok: true, applied: true, status: 'deep_review' })
    expect(d.applyChain).toHaveBeenCalled()
    expect(inserts.some(x => x.table === 'lineage_review_suggestions')).toBe(false)
    expect(updates).toContainEqual(expect.objectContaining({ table: 'beneficiaries', row: expect.objectContaining({ eligibility_status: 'deep_review' }) }))
  })

  it('המשפחה עצמה בתוך חמשת הדורות — הסיבה אומרת זאת במפורש', () => {
    expect(mismatchReason(chain('א', 'ב', 'ג').slice(0, 4), 4)).toBe('המשפחה עצמה רשומה בדור 4, בתוך חמשת הדורות הראשונים')
  })

  it('ממתין לאישור, תיקון שלא תואם — נכנס מיד לעץ ולכרטסת, בלי בקשה נפרדת', async () => {
    const { db, inserts } = fakeDb(BEN)
    const d = deps(TREE, 'n6')
    const res = await saveChainFromLink(db, d, inv, chain('א', 'שגוי', 'ג', 'ד', 'ה'), (n) => n !== 'שגוי')
    expect(res).toMatchObject({ ok: true, applied: true })
    expect(d.applyChain).toHaveBeenCalled()
    expect(inserts.some(x => x.table === 'lineage_review_suggestions')).toBe(false)
  })

  it('מצב מעורפל בעץ — נכנס לתור ולא נכשל', async () => {
    const { db, inserts } = fakeDb(BEN)
    const res = await saveChainFromLink(db, deps(TREE, null, { throws: 'מעורפל' }), inv, chain('א', 'ב', 'ג', 'ד', 'ה'), approvedAll)
    expect(res).toMatchObject({ ok: true, applied: false })
    expect(inserts).toHaveLength(1)
  })

  it('דילוג דורות בעץ — בדיקה מעמיקה', async () => {
    const gapTree = [...TREE, { id: 'g', parent_id: 'n5', generation: 8, name: 'קפיצה' }]
    const { db } = fakeDb(BEN)
    const res = await saveChainFromLink(db, deps(gapTree, 'g'), inv, chain('א', 'ב', 'ג', 'ד', 'קפיצה'), approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true, status: 'deep_review' })
  })

  it('אין מגבלה של 12 דורות חדשים', async () => {
    const { db } = fakeDb(BEN)
    const many = chain('א', 'ב', 'ג', 'ד', ...Array.from({ length: 20 }, (_, i) => `חדש${i}`))
    const d = deps(TREE, 'n5')
    await saveChainFromLink(db, d, inv, many, approvedAll)
    expect(d.applyChain).toHaveBeenCalledWith(db, 'b1', many)
  })
})

describe('earlyOk', () => {
  it('הנמען בדור 5 ומטה — לא תקין', () => {
    expect(earlyOk(chain('א', 'ב', 'ג'), approvedAll).ok).toBe(false)
    expect(earlyOk(chain('א', 'ב', 'ג', 'ד'), approvedAll).ok).toBe(false)
  })
  it('שרשרת של 6 דורות תקינה', () => {
    expect(earlyOk(chain('א', 'ב', 'ג', 'ד', 'ה'), approvedAll)).toEqual({ ok: true })
  })
})

// ── הבאג של 25.11: תיקון שם בדור קיים "לא נקלט" ──
// applyChain מתאימה לפי שם הבעל, ולכן שם האישה המתוקן נזרק והשרשרת נבנתה
// מחדש מהצומת עם השם הישן.
describe('תיקון שם בדור קיים וחישוב מחדש של הבדיקה המעמיקה', () => {
  const OLD = 'רבי עזרא ומרת gyhk rcev זלצמן'
  const NEW = 'רבי עזרא ומרת רחל זלצמן'
  const SALZ: Node[] = [...TREE, { id: 'n7', parent_id: 'n6', generation: 7, name: OLD, relation: 'son' }]
  const stored = [...chain('א', 'ב', 'ג', 'ד', 'ה', OLD)].map(c => ({ ...c }))
  const BEN7 = { ...BEN, lineage_chain: stored, lineage_node_id: 'n7' }
  const pass = vi.fn(async () => ({ deep: false, finding: null, unknown: false, reason: null }))
  const fail = (reason: string) => vi.fn(async () => ({ deep: true, finding: null, unknown: false, reason }))

  it('מנהל: השם המתוקן נכתב לצומת ולשרשרת, ומשפחות תחת הצומת מתרעננות', async () => {
    const { db, updates } = fakeDb(BEN7)
    const d = { ...deps(SALZ, 'n7'), resyncSubtree: vi.fn(async () => 0) }
    const res = await saveChainByStaff(db, d, 'b1', chain('א', 'ב', 'ג', 'ד', 'ה', NEW), 'u1')
    expect(res).toMatchObject({ ok: true, applied: true })
    expect(updates).toContainEqual({ table: 'lineage_nodes', row: { name: NEW }, id: 'n7' })
    const benUpd = updates.find(u => u.table === 'beneficiaries' && 'lineage_chain' in u.row)!
    expect((benUpd.row.lineage_chain as { name: string }[]).at(-1)!.name).toBe(NEW)
    expect(d.resyncSubtree).toHaveBeenCalledWith(db, expect.anything(), 'n7')
  })

  it('מזכירה בלי עריכת עץ: הדור של המשפחה מתוקן, דור משותף למעלה לא', async () => {
    const { db, updates } = fakeDb(BEN7)
    await saveChainByStaff(db, deps(SALZ, 'n7'), 'b1', chain('א', 'ב', 'שונה', 'ד', 'ה', NEW), 'u1', { canEditTree: false })
    const renames = updates.filter(u => u.table === 'lineage_nodes')
    expect(renames).toEqual([{ table: 'lineage_nodes', row: { name: NEW }, id: 'n7' }])
  })

  it('עורך עץ: שם שונה בדורות 2–5 (הקובץ המאושר) לא נכתב לצומת המשותף — הבאג של הכתב סופר 18.12', async () => {
    const { db, updates } = fakeDb(BEN7)
    await saveChainByStaff(db, deps(SALZ, 'n7'), 'b1', chain('א', 'ב-אחר', 'ג', 'ד', 'ה', NEW), 'u1', { canEditTree: true })
    const renames = updates.filter(u => u.table === 'lineage_nodes')
    expect(renames).toEqual([{ table: 'lineage_nodes', row: { name: NEW }, id: 'n7' }])
  })

  it('הוספת בן/בת זוג לצומת *מאושר* בדורות 2–5 לא נכתבת לעץ; לצומת ממתין — כן (20.12, מרת גיטל קורניצר)', async () => {
    const T: Node[] = SALZ.map(n => n.id === 'n2' ? { ...n, name: 'רבי משה כהן', status: 'verified' } as Node
      : n.id === 'n3' ? { ...n, name: 'רבי אהרן לוי', status: 'pending' } as Node : n)
    const { db, updates } = fakeDb(BEN7)
    await saveChainByStaff(db, deps(T, 'n7'), 'b1',
      chain('רבי משה ומרת שרה כהן', 'רבי אהרן ומרת רחל לוי', 'ג', 'ד', 'ה', OLD), 'u1', { canEditTree: false })
    const renames = updates.filter(u => u.table === 'lineage_nodes')
    expect(renames).toEqual([{ table: 'lineage_nodes', row: { name: 'רבי אהרן ומרת רחל לוי' }, id: 'n3' }])
  })

  it('שם שלא שונה מול השרשרת השמורה לא דורס את העץ', async () => {
    const { db, updates } = fakeDb({ ...BEN7, lineage_chain: stored.map(s => s.generation === 3 ? { ...s, name: 'ב-ישן' } : s) })
    await saveChainByStaff(db, deps(SALZ, 'n7'), 'b1', chain('א', 'ב-ישן', 'ג', 'ד', 'ה', OLD), 'u1')
    expect(updates.some(u => u.table === 'lineage_nodes')).toBe(false)
  })

  it('מנהל, כרטסת בבדיקה מעמיקה ותקינה אחרי התיקון — משתחררת לממתין והסיבה נמחקת', async () => {
    const { db, updates } = fakeDb({ ...BEN7, eligibility_status: 'deep_review' })
    const res = await saveChainByStaff(db, { ...deps(SALZ, 'n7'), gate: pass }, 'b1', chain('א', 'ב', 'ג', 'ד', 'ה', NEW), 'u1')
    expect(res).toMatchObject({ ok: true, status: 'pending' })
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'pending', deep_review_reason: null }, id: 'b1' })
  })

  it('מנהל, עדיין לא תקין — נשאר בבדיקה מעמיקה עם הסיבה העדכנית', async () => {
    const { db, updates } = fakeDb({ ...BEN7, eligibility_status: 'deep_review' })
    await saveChainByStaff(db, { ...deps(SALZ, 'n7'), gate: fail('דור 2–5 אינו בקובץ המאושר (דור 3)') }, 'b1', chain('א', 'ב', 'ג', 'ד', 'ה', NEW), 'u1')
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { deep_review_reason: 'דור 2–5 אינו בקובץ המאושר (דור 3)' }, id: 'b1' })
    expect(updates.some(u => u.row.eligibility_status)).toBe(false)
  })

  it('מנהל, כרטסת שאינה בבדיקה מעמיקה — הסטטוס לא נוגעים', async () => {
    const { db, updates } = fakeDb(BEN7)
    const gate = fail('x')
    await saveChainByStaff(db, { ...deps(SALZ, 'n7'), gate }, 'b1', chain('א', 'ב', 'ג', 'ד', 'ה', NEW), 'u1')
    expect(gate).not.toHaveBeenCalled()
    expect(updates.some(u => 'eligibility_status' in u.row || 'deep_review_reason' in u.row)).toBe(false)
  })

  const inv = { token: 't1', root_node_id: 'r', recipient_name: 'עזרא', beneficiary_id: 'b1' }

  it('קישור: המשפחה מתקנת את השם שלה — נכתב לצומת ולשרשרת, וחוזר לממתין בלי סיבה', async () => {
    const { db, updates } = fakeDb({ ...BEN7, eligibility_status: 'deep_review' })
    const res = await saveChainFromLink(db, { ...deps(SALZ, 'n7'), gate: pass }, inv, chain('א', 'ב', 'ג', 'ד', 'ה', NEW), approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true, status: 'pending' })
    expect(updates).toContainEqual({ table: 'lineage_nodes', row: { name: NEW }, id: 'n7' })
    const benUpd = updates.find(u => u.table === 'beneficiaries' && 'lineage_chain' in u.row)!
    expect((benUpd.row.lineage_chain as { name: string }[]).at(-1)!.name).toBe(NEW)
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'pending', deep_review_reason: null }, id: 'b1' })
  })

  // 🔴 #642: שני התרחישים של השחרור האוטומטי אחרי תיקון מהקישור.
  it('קישור: חזר מבירור ותיקן סדר תקין (7 דורות, השער עובר) — עובר אוטומטית לאישור רגיל', async () => {
    const { db, updates } = fakeDb({ ...BEN7, eligibility_status: 'deep_review', deep_review_reason: 'דור 2–5 אינו בקובץ המאושר (דור 3)' })
    const res = await saveChainFromLink(db, { ...deps(SALZ, 'n7'), gate: pass }, inv, chain('א', 'ב', 'ג', 'ד', 'ה', OLD), approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true, status: 'pending' })
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'pending', deep_review_reason: null }, id: 'b1' })
  })

  // 🔴 03.12 ערב: דור 6 כבר לא נדחה ולא נשאר בבדיקה מעמיקה — חוזר לממתין לאישור ראשוני.
  it('קישור: תיקון שמגיע לדור 6 — חוזר לממתין לאישור ראשוני', async () => {
    const { db, updates } = fakeDb({ ...BEN, lineage_chain: chain('א', 'ב', 'ג', 'ד'), lineage_node_id: 'n6', eligibility_status: 'deep_review' })
    const res = await saveChainFromLink(db, { ...deps(TREE, 'n6'), gate: pass }, inv, chain('א', 'ב', 'ג', 'ד', 'ה'), approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true, status: 'pending' })
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'pending', deep_review_reason: null }, id: 'b1' })
  })

  it('קישור: דור משותף למעלה לא משתנה בעץ', async () => {
    const { db, updates } = fakeDb(BEN7)
    await saveChainFromLink(db, { ...deps(SALZ, 'n7'), gate: pass }, inv, chain('א', 'ב', 'ג', 'ד', 'ה-אחר', NEW), approvedAll)
    expect(updates.filter(u => u.table === 'lineage_nodes')).toEqual([{ table: 'lineage_nodes', row: { name: NEW }, id: 'n7' }])
  })

  it('קישור: השער המלא נכשל — בדיקה מעמיקה עם הסיבה', async () => {
    const { db, updates } = fakeDb(BEN7)
    const res = await saveChainFromLink(db, { ...deps(SALZ, 'n7'), gate: fail('דילוג דורות (דור 7)') }, inv, chain('א', 'ב', 'ג', 'ד', 'ה', NEW), approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true, status: 'deep_review' })
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'deep_review', deep_review_reason: 'דילוג דורות (דור 7)' }, id: 'b1' })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 (שלמה) — הכללים של תיקון המשפחה: נגעה בחמשת הדורות הראשונים → בדיקה
// מעמיקה; לא נגעה → ממתין לאישור. המקרה המקורי: משפחה הוסיפה שמות נשים
// בדורות 6–8 בלבד.
// ─────────────────────────────────────────────────────────────────────────────
describe('תיקון המשפחה — חמשת הדורות הראשונים', () => {
  const inv = { token: 't1', root_node_id: 'r', recipient_name: 'משפחת בדיקה', beneficiary_id: 'b1' }
  const pass = vi.fn(async () => ({ deep: false, finding: null, unknown: false, reason: null }))
  const T8: Node[] = [...TREE,
    { id: 'n7', parent_id: 'n6', generation: 7, name: 'ו', relation: 'son_in_law' },
    { id: 'n8', parent_id: 'n7', generation: 8, name: 'ז', relation: 'son' }]
  const saved = chain('א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז')

  it('ממתין לאישור, שינוי רק בדורות 6 ומטה — נכנס מיד ונשאר ממתין לאישור', async () => {
    const { db, updates } = fakeDb({ ...BEN, lineage_chain: saved, lineage_node_id: 'n8' })
    const c = chain('א', 'ב', 'ג', 'ד', 'ה', 'ו ומרת רבקה', 'ז')
    const res = await saveChainFromLink(db, { ...deps(T8, 'n8'), gate: pass }, inv, c, approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true, status: 'pending' })
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'pending', deep_review_reason: null }, id: 'b1' })
  })

  it('בבדיקה מעמיקה בגלל הקובץ, תיקון שלא נוגע בדורות 2–5 והשער עובר — משתחרר לממתין', async () => {
    const { db, updates } = fakeDb({ ...BEN, lineage_chain: saved, lineage_node_id: 'n8', eligibility_status: 'deep_review', deep_review_reason: tooFewReason(6) })
    await saveChainFromLink(db, { ...deps(T8, 'n8'), gate: pass }, inv, chain('א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז'), approvedAll)
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'pending', deep_review_reason: null }, id: 'b1' })
  })

  it('ממתין לאישור, שינה את דור 4 — בדיקה מעמיקה גם כשהשער עובר', async () => {
    const tree: Node[] = [...TREE.slice(0, 4), { id: 'x4', parent_id: 'n3', generation: 4, name: 'ג-אחר', relation: 'son' },
      { id: 'x5', parent_id: 'x4', generation: 5, name: 'ד', relation: 'son' }, { id: 'x6', parent_id: 'x5', generation: 6, name: 'ה', relation: 'son' },
      { id: 'x7', parent_id: 'x6', generation: 7, name: 'ו', relation: 'son' }]
    const { db, updates } = fakeDb({ ...BEN, lineage_chain: saved, lineage_node_id: 'n8' })
    const res = await saveChainFromLink(db, { ...deps(tree, 'x7'), gate: pass }, inv, chain('א', 'ב', 'ג-אחר', 'ד', 'ה', 'ו'), approvedAll)
    expect(res).toMatchObject({ ok: true, applied: true, status: 'deep_review' })
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'deep_review', deep_review_reason: familyEarlyEditReason(4) }, id: 'b1' })
  })

  it('נגיעה קודמת שעוד לא נבדקה — תיקון נוסף בדור 7 בלבד לא משחרר', async () => {
    const { db, updates } = fakeDb({ ...BEN, lineage_chain: saved, lineage_node_id: 'n8', eligibility_status: 'deep_review', deep_review_reason: familyEarlyEditReason(4) })
    await saveChainFromLink(db, { ...deps(T8, 'n8'), gate: pass }, inv, chain('א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז'), approvedAll)
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'deep_review', deep_review_reason: familyEarlyEditReason(4) }, id: 'b1' })
  })

  it('הערה שהמזכירות הקלידה — תיקון של המשפחה לא מוחק אותה ולא משחרר', async () => {
    const { db, updates } = fakeDb({ ...BEN, lineage_chain: saved, lineage_node_id: 'n8', eligibility_status: 'deep_review', deep_review_reason: 'לבדוק מול הרב' })
    await saveChainFromLink(db, { ...deps(T8, 'n8'), gate: pass }, inv, chain('א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז'), approvedAll)
    expect(updates).toContainEqual({ table: 'beneficiaries', row: { eligibility_status: 'deep_review', deep_review_reason: 'לבדוק מול הרב' }, id: 'b1' })
  })
})

// 🔴 16.12 (שלמה): לחריג אין שום קשר לסדר הדורות (lib/specialNoLineage).
describe('אישור מיוחד — אין שמירת סדר דורות', () => {
  it('הצוות לא שומר סדר דורות לחריג, והעץ לא נוגע', async () => {
    const { db, updates } = fakeDb({ ...BEN, is_special: true, eligibility_status: 'approved' })
    const d = deps(TREE, 'n4')
    const res = await saveChainByStaff(db, d, 'b1', chain('א', 'ב', 'ג'), 'u1')
    expect(res).toMatchObject({ ok: false, locked: true })
    expect(d.applyChain).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
  })
  it('קישור התיקון לא שומר סדר דורות לחריג, גם כשהוא ממתין', async () => {
    const { db, updates, inserts } = fakeDb({ ...BEN, is_special: true, eligibility_status: 'pending' })
    const d = deps(TREE, 'n4')
    const res = await saveChainFromLink(db, d, { token: 't1', root_node_id: 'r', recipient_name: 'חיה', beneficiary_id: 'b1' }, chain('א', 'ב', 'ג'), approvedAll)
    expect(res).toMatchObject({ ok: false, locked: true })
    expect(d.applyChain).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
    expect(inserts).toHaveLength(0)
  })
})
