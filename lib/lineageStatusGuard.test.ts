import { describe, it, expect } from 'vitest'
import { buildApprovedRefTree } from './lineageApprovedRef'
import { findProtected, protectedMessage, type GuardNode } from './lineageStatusGuard'
import { planRefHeal, subtreeOf } from './lineageRefHeal'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 (02.12) המקרה האמיתי: הכתב סופר (דור 2) חזר ל"ממתין" כשבניו מאושרים,
// ו-220 צמתים מאושרים נעלמו מהבורר.
// ─────────────────────────────────────────────────────────────────────────────

const ref = buildApprovedRefTree([
  { key: 'r1', name: 'החתם סופר', generation: 1, parent_key: null },
  { key: 'r2', name: 'רבי אברהם שמואל בנימין בעל הכתב סופר', generation: 2, parent_key: 'r1' },
  { key: 'r3', name: 'רבי שמעון סופר "בעל מכתב סופר"', generation: 2, parent_key: 'r1' },
  { key: 'r4', name: 'רבי שמחה בונם ורחל סופר "בעל שבט סופר"', generation: 3, parent_key: 'r2' },
  { key: 'r5', name: 'רבי שלמה אלכסנדרי והינדא סופר', generation: 3, parent_key: 'r3' },
])

const ROOT: GuardNode = { id: 'root', name: 'מרן החתם סופר זי"ע', parent_id: null, generation: 1, status: 'verified' }
const KSAV = (status: string): GuardNode => ({ id: 'ksav', name: 'רבי אברהם שמואל בנימין בעל הכתב סופר', parent_id: 'root', generation: 2, status })
const SHEVET: GuardNode = { id: 'shevet', name: 'רבי שמחה בונם ורחל סופר "בעל שבט סופר"', parent_id: 'ksav', generation: 3, status: 'verified' }
const MICHTAV: GuardNode = { id: 'michtav', name: 'רבי שמעון סופר "בעל מכתב סופר"', parent_id: 'root', generation: 2, status: 'verified' }
const ALEX = (status: string): GuardNode => ({ id: 'alex', name: 'רבי שלמה אלכסנדרי והינדא סופר', parent_id: 'michtav', generation: 3, status })
const ALEX_KID: GuardNode = { id: 'alexkid', name: 'רבי בנימין דב שרייבר', parent_id: 'alex', generation: 4, status: 'verified' }

describe('findProtected — שומר ההורדה', () => {
  it('הכתב סופר מהקובץ המאושר לא יורד ל"ממתין"', () => {
    const p = findProtected([ROOT, KSAV('verified'), SHEVET], ['ksav'], 'pending', ref)
    expect(p).toEqual([{ id: 'ksav', name: KSAV('verified').name, reason: 'approved_ref' }])
    expect(protectedMessage(p)).toContain('הקובץ המאושר')
  })

  it('גם לא נדחה', () => {
    expect(findProtected([ROOT, KSAV('verified'), SHEVET], ['ksav'], 'rejected', ref)).toHaveLength(1)
  })

  it('השורש מוגן תמיד', () => {
    expect(findProtected([ROOT], ['root'], 'pending', ref)[0].reason).toBe('root')
  })

  it('צומת מחוץ לקובץ עם צאצא מאושר — לא יורד לממתין, אבל כן נדחה (הדחייה יורדת לכל הענף)', () => {
    const p6: GuardNode = { id: 'g6', name: 'רבי פלוני', parent_id: 'x', generation: 6, status: 'verified' }
    const p7: GuardNode = { id: 'g7', name: 'רבי אלמוני', parent_id: 'g6', generation: 7, status: 'verified' }
    expect(findProtected([p6, p7], ['g6'], 'pending', ref)[0].reason).toBe('verified_below')
    expect(findProtected([p6, p7], ['g6'], 'rejected', ref)).toEqual([])
  })

  it('הורדת ענף שלם לממתין באותה פעולה — הצאצאים שבפעולה לא חוסמים', () => {
    const p6: GuardNode = { id: 'g6', name: 'רבי פלוני', parent_id: 'x', generation: 6, status: 'verified' }
    const p7: GuardNode = { id: 'g7', name: 'רבי אלמוני', parent_id: 'g6', generation: 7, status: 'verified' }
    expect(findProtected([p6, p7], ['g6', 'g7'], 'pending', ref)).toEqual([])
  })

  it('כפיל ממתין בלי צאצאים מאושרים — לא מוגן (אותו ממזגים/דוחים)', () => {
    const dup: GuardNode = { ...KSAV('pending'), id: 'dup' }
    expect(findProtected([ROOT, KSAV('verified'), SHEVET, dup], ['dup'], 'rejected', ref)).toEqual([])
  })

  it('צאצא אמיתי בדור 9 — יורד כרגיל', () => {
    const leaf: GuardNode = { id: 'l', name: 'רבי משה כהן', parent_id: 'x', generation: 9, status: 'verified' }
    expect(findProtected([leaf], ['l'], 'pending', ref)).toEqual([])
  })

  it('כשל בטעינת הקובץ (ref=null) — חוסם בדורות 2–5, לא מתיר בשקט', () => {
    expect(findProtected([ROOT, KSAV('verified'), SHEVET], ['ksav'], 'pending', null)).toHaveLength(1)
  })
})

describe('planRefHeal — ריפוי הענף', () => {
  it('הכתב סופר בממתין ובנו מאושר — חוזר לאישור', () => {
    const steps = planRefHeal([ROOT, KSAV('pending'), SHEVET], ref)
    expect(steps.map(s => s.id)).toEqual(['ksav'])
  })

  it('גם מנדחה', () => {
    expect(planRefHeal([ROOT, KSAV('rejected'), SHEVET], ref).map(s => s.id)).toEqual(['ksav'])
  })

  it('דור 3 תחת המכתב סופר (רבי שלמה אלכסנדרי) — חוזר', () => {
    expect(planRefHeal([ROOT, MICHTAV, ALEX('pending'), ALEX_KID], ref).map(s => s.id)).toEqual(['alex'])
  })

  it('בלי ילד מאושר — לא נוגעים (אין עדות שהיה מאושר)', () => {
    expect(planRefHeal([ROOT, KSAV('pending')], ref)).toEqual([])
  })

  it('יש כבר אח מאושר באותו שם — לא מכפילים', () => {
    const twin: GuardNode = { ...KSAV('verified'), id: 'ksav2' }
    expect(planRefHeal([ROOT, twin, KSAV('pending'), SHEVET], ref)).toEqual([])
  })

  it('צומת שאינו בקובץ המאושר — לא נוגעים', () => {
    const other: GuardNode = { id: 'o', name: 'רבי יוסף סופר', parent_id: 'root', generation: 2, status: 'pending' }
    const kid: GuardNode = { id: 'ok', name: 'רבי משה', parent_id: 'o', generation: 3, status: 'verified' }
    expect(planRefHeal([ROOT, other, kid], ref)).toEqual([])
  })

  it('תת-העץ של צומת שרופא כולל את הנכדים', () => {
    const s = subtreeOf([ROOT, KSAV('pending'), SHEVET, { ...SHEVET, id: 'gk', parent_id: 'shevet' }], ['ksav'])
    expect([...s].sort()).toEqual(['gk', 'ksav', 'shevet'])
  })
})

// 🔴 (02.12) הריפוי הראשון נכשל: approval_source='ref_heal' נדחה ב-check constraint של המסד
// (legacy|staff|bulk|family|import — supabase/migrations/20260906_lineage_approval_provenance.sql).
describe('runRefHeal — ערך approval_source מותר במסד', () => {
  it('כותב רק ערך מהרשימה שהמסד מתיר', async () => {
    const fs = await import('fs')
    const src = fs.readFileSync('lib/lineageRefHeal.ts', 'utf8')
    const used = [...src.matchAll(/approval_source:\s*'([a-z_]+)'/g)].map(m => m[1])
    expect(used.length).toBeGreaterThan(0)
    for (const v of used) expect(['legacy', 'staff', 'bulk', 'family', 'import']).toContain(v)
  })
})
