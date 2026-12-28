// ─────────────────────────────────────────────────────────────────────────────
// הכרעות "אימות מול הספרים": שילוב ההכרעות השמורות בדוח (טהור).
//
// 🔴 אותה פונקציה מזינה את שלושת השלבים במסך — תמונת המצב, תור ההכרעות והיומן —
// כדי שהמספרים לא יחלקו זה על זה.
//
// הכלל: שם שהוכרע "כן" נחשב תקין (המשפחות שתחתיו עוברות ל"תקין"). "לא" ו"צריך
// בירור" יוצאים מהתור אבל המשפחות אינן תקינות: הן נספרות בנפרד.
// ─────────────────────────────────────────────────────────────────────────────

import type { BreakItem, SourceVerifyReport } from './lineageSourceVerify'

export type Decision = 'yes' | 'no' | 'later'
export const DECISION_LABEL: Record<Decision, string> = { yes: 'אושר', no: 'טעות ברישום', later: 'בבירור' }
export const isDecision = (v: unknown): v is Decision => v === 'yes' || v === 'no' || v === 'later'

export interface DecisionRow {
  key: string
  parent_person_id: string
  label: string
  decision: Decision
  note: string | null
  families_at_decision: number
  decided_at: string
}

export type ItemKind = 'full' | 'partial'
export interface QueueItem extends BreakItem { kind: ItemKind; decision: Decision | null }

export interface BranchView { id: string; name: string; source: string; total: number; ok: number; waiting: number; openNames: number }

export interface VerifyView {
  /** כל השמות להכרעה, מהגדול לקטן; שמות שהוכרעו נשארים ברשימה עם ההכרעה. */
  items: QueueItem[]
  open: QueueItem[]
  totals: { families: number; ok: number; waiting: number; wrong: number; inquiry: number; missing: number }
  branches: BranchView[]
  /** כמה משפחות מסדירות 20 ההכרעות הפתוחות הגדולות. */
  top20Families: number
}

export function buildVerifyView(report: SourceVerifyReport, decisions: DecisionRow[]): VerifyView {
  const dec = new Map(decisions.map(d => [d.key, d.decision]))
  const items: QueueItem[] = [
    ...report.exceptions.map(i => ({ ...i, kind: 'full' as const, decision: dec.get(i.key) ?? null })),
    ...report.partial.map(i => ({ ...i, kind: 'partial' as const, decision: dec.get(i.key) ?? null })),
  ].sort((a, b) => b.families - a.families || a.label.localeCompare(b.label, 'he'))
  const open = items.filter(i => !i.decision)

  const sum = (xs: QueueItem[]) => xs.reduce((s, i) => s + i.families, 0)
  const v = report.families.byVerdict
  const queued = v.exception + v.partial
  const wrong = sum(items.filter(i => i.decision === 'no'))
  const inquiry = sum(items.filter(i => i.decision === 'later'))
  // ⚠️ queued נספר לפי משפחות ו-items לפי צמתים; צומת שנדחה בלי משפחות אינו בתור,
  // ולכן ההפרש (אם יש) נשאר ב"מחכות" ולא נעלם.
  const approved = sum(items.filter(i => i.decision === 'yes'))
  const totals = {
    families: report.families.total,
    ok: v.full + v.anchored + approved,
    waiting: Math.max(0, queued - approved - wrong - inquiry),
    wrong, inquiry,
    missing: v.none + v.gen2 + v.detached,
  }

  const branches: BranchView[] = report.branches.map(b => {
    const mine = items.filter(i => i.branchId === b.person.id)
    const notOk = sum(mine.filter(i => i.decision !== 'yes'))
    return {
      id: b.person.id, name: b.person.name, source: b.person.source, total: b.families,
      ok: Math.max(0, b.families - notOk), waiting: sum(mine.filter(i => !i.decision)),
      openNames: mine.filter(i => !i.decision).length,
    }
  })
  return { items, open, totals, branches, top20Families: sum(open.slice(0, 20)) }
}
