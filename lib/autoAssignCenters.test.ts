import { describe, it, expect } from 'vitest'
import { buildAssignPlan, type AssignCenter, type AssignRecipient } from './autoAssignCenters'

const centers: AssignCenter[] = [
  { id: 'jm-big', name: 'אזור מאה שערים', city: 'ירושלים', taken: 439 },
  { id: 'jm-small', name: 'שכונת רמות פולין', city: 'ירושלים', taken: 165 },
  { id: 'bb', name: 'אזור סקולוב', city: 'בני ברק', taken: 506 },
  { id: 'arad', name: 'ערד', city: 'ערד', taken: 46 },
]

const rec = (id: string, city: string | null, extra: Partial<AssignRecipient> = {}): AssignRecipient =>
  ({ id, city, ...extra })

describe('buildAssignPlan — התאמה לפי עיר', () => {
  it('משבץ לעיר המתאימה', () => {
    const p = buildAssignPlan([rec('a', 'ערד')], centers)
    expect(p.rows).toEqual([
      { recipientId: 'a', centerId: 'arad', centerName: 'ערד', city: 'ערד' },
    ])
  })

  // 🔴 שלמה, 03.12: בעיר עם כמה מוקדים — אחד מהם באקראי.
  it('בעיר עם כמה מוקדים — באקראי ביניהם', () => {
    const low = buildAssignPlan([rec('a', 'ירושלים')], centers, { random: () => 0 })
    const high = buildAssignPlan([rec('a', 'ירושלים')], centers, { random: () => 0.99 })
    expect(new Set([low.rows[0].centerId, high.rows[0].centerId])).toEqual(new Set(['jm-big', 'jm-small']))
  })

  it('בני ברק — רק חזון איש, גם כשיש שם מוקדים גדולים יותר', () => {
    const bb: AssignCenter[] = [
      { id: 'sk', name: 'אזור סקולוב', city: 'בני ברק', taken: 500 },
      { id: 'ch', name: 'אזור חזון איש', city: 'בני ברק', taken: 10 },
    ]
    for (const x of [0, 0.5, 0.99]) {
      expect(buildAssignPlan([rec('a', 'בני ברק')], bb, { random: () => x }).rows[0].centerId).toBe('ch')
    }
  })

  it('גרשיים ורווחים כפולים אינם מונעים התאמה', () => {
    const p = buildAssignPlan([rec('a', 'בני  ברק'), rec('b', 'בני ברק')], centers)
    expect(p.rows).toHaveLength(2)
    expect(p.rows.every(r => r.centerId === 'bb')).toBe(true)
  })

  it('מוקד "לוד - אחיסמך" משרת את תושבי לוד', () => {
    const p = buildAssignPlan([rec('a', 'לוד')], [{ id: 'lod', name: 'לוד - אחיסמך', city: 'לוד - אחיסמך', taken: 3 }])
    expect(p.rows[0]?.centerId).toBe('lod')
  })

  it('עיר ללא מוקד — מדווחת ואינה משובצת', () => {
    const p = buildAssignPlan([rec('a', 'דימונה'), rec('b', 'דימונה'), rec('c', 'ערד')], centers)
    expect(p.rows).toHaveLength(1)
    expect(p.noCenterInCity).toEqual([{ city: 'דימונה', count: 2 }])
  })

  it('כרטסת ללא עיר נספרת בנפרד', () => {
    const p = buildAssignPlan([rec('a', null), rec('b', '  ')], centers)
    expect(p.rows).toHaveLength(0)
    expect(p.noCity).toBe(2)
  })
})

// 🔴 הכלל החשוב ביותר: שיבוץ נועל את הבחירה. אין לשבץ משפחה שעדיין
// רשאית לבחור בעצמה — היא הייתה מגלה מוקד שנקבע לה בזמן שהמועד פתוח.
describe('buildAssignPlan — לא נוגע במי שעוד רשאי לבחור', () => {
  it('מדלג על הוספה ידנית ועל מי שסומן', () => {
    const p = buildAssignPlan([
      rec('a', 'ערד', { source: 'admin' }),
      rec('b', 'ערד', { source: 'portal', deadline_extended: true }),
      rec('c', 'ערד', { source: 'portal' }),
    ], centers)
    expect(p.rows.map(r => r.recipientId)).toEqual(['c'])
    expect(p.skippedStillOpen).toBe(2)
  })

  it('skipExtended=false משבץ גם אותם', () => {
    const p = buildAssignPlan(
      [rec('a', 'ערד', { source: 'admin' })], centers, { skipExtended: false },
    )
    expect(p.rows).toHaveLength(1)
    expect(p.skippedStillOpen).toBe(0)
  })
})

describe('buildAssignPlan — התצוגה המקדימה', () => {
  it('מסכם לפי מוקד, מהגדול לקטן', () => {
    const p = buildAssignPlan([
      rec('a', 'ירושלים'), rec('b', 'ירושלים'), rec('c', 'ערד'),
    ], centers, { random: () => 0 })
    expect(p.byCenter).toEqual([
      { centerId: 'jm-big', centerName: 'אזור מאה שערים', count: 2, taken: 439 },
      { centerId: 'arad', centerName: 'ערד', count: 1, taken: 46 },
    ])
  })

  it('רשימה ריקה אינה קורסת', () => {
    const p = buildAssignPlan([], centers)
    expect(p.rows).toHaveLength(0)
    expect(p.byCenter).toHaveLength(0)
  })

  // ⚠️ אותו random — אותה תוצאה, בלי קשר לסדר שהמסד החזיר.
  it('הבחירה אינה תלויה בסדר הקלט', () => {
    const tied: AssignCenter[] = [
      { id: 'b', name: 'בית', city: 'עיר', taken: 10 },
      { id: 'a', name: 'אלף', city: 'עיר', taken: 10 },
    ]
    const p1 = buildAssignPlan([rec('x', 'עיר')], tied, { random: () => 0 })
    const p2 = buildAssignPlan([rec('x', 'עיר')], [...tied].reverse(), { random: () => 0 })
    expect(p1.rows[0].centerId).toBe(p2.rows[0].centerId)
  })
})
