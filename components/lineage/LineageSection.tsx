'use client'
// ─────────────────────────────────────────────────────────────────────────────
// 🔴 סדר הדורות של משפחה — תצוגה ותיקון, במקום אחד לכל המסכים של המשפחה.
//
// (02.12, בקשת שלמה) "בכל מקום ייראה אותו דבר ויעבוד אותו דבר".
// (15.12) גם קישור התיקון משתמש ברכיב הזה. כל המסכים של המשפחה:
//   • האזור האישי (PersonalArea) • טפסי לידה והלוואה (LineageCheckCard)
//   • טופס הסיוע (AidWizard) • קישור התיקון (app/lineage-review)
// התצוגה תמיד LineageStairs (העיצוב של הכרטסת בניהול), והתיקון תמיד LineageBuilder,
// טעון מראש בשרשרת הרשומה. השמירה בשרת תמיד דרך saveFamilyChain.
//
// 🔴 (15.12) צבעים, הדור השגוי, והאם מותר לתקן — מהשרת, מקור אחד:
//   באזור האישי /api/portal/lineage-colors · בקישור דרך props מאותו חישוב.
//   משפחה מאושרת: אין כפתור תיקון, רק הסבר (lib/familyLineageEdit).
//
// ⚠️ שינוי בנראות או בהתנהגות — כאן, ב-LineageStairs או ב-LineageBuilder בלבד.
// מסך שמצייר שרשרת בעצמו חוזר לבעיה.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react'
import { GitBranch, Loader2, Lock } from 'lucide-react'
import s from '@/app/admin/beneficiaries/[id]/LineageChainChips.module.css'
import LineageStairs, { type StairGen } from './LineageStairs'
import { LineageBuilder, type LineageResult } from './LineageBuilder'
import { displayChain } from '@/lib/lineageDisplayChain'
import { prefillForBuilder } from '@/lib/lineageBuilderChain'
import { rel } from '@/lib/lineageChainEdit'
import { tooFewMessage } from '@/lib/minGenerations'

export type FamilyChain = { generation: number; name: string; relation?: 'son' | 'son_in_law' | null }[]
export type GenColors = Record<number, 'green' | 'orange' | 'red'>

/** תשובת השמירה — אותו מבנה מהאזור האישי ומהקישור. */
export interface FamilySaveAnswer { error?: string; lineage_chain?: FamilyChain | null; tooFew?: boolean; message?: string; locked?: boolean }

/** שורות התצוגה מהשרשרת השמורה — דרך displayChain, כמו בכל המסכים. */
// 🔴 15.12 (שלמה: "תצבע גם אצל המשפחות, חייב שיהיה אחיד לכולם") — colors: צבע כל דור מהשרת,
// אותו חישוב כמו בניהול. הדור שנכשל בבדיקה תמיד אדום.
export function stairsOf(chain: FamilyChain | null | undefined, manual?: string[] | null, failedGen?: number | null, colors?: GenColors | null): StairGen[] {
  return displayChain(chain ?? null, null, manual ?? null).map(c => ({
    generation: c.generation,
    name: c.name,
    relation: c.relation ?? null,
    color: failedGen != null && c.generation === failedGen ? 'red' as const : (colors?.[c.generation] ?? undefined),
  }))
}

/** שליחה לאזור האישי (ברירת המחדל). הקישור מעביר שליחה משלו (עם הטוקן). */
async function portalSubmit(chain: FamilyChain): Promise<FamilySaveAnswer> {
  const res = await fetch('/api/portal/lineage-fix', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chain }),
  })
  const d = await res.json().catch(() => ({}))
  if (!res.ok) return { error: d.error ?? 'שליחת התיקון נכשלה', tooFew: !!d.tooFew, message: d.message, locked: !!d.locked }
  return { lineage_chain: Array.isArray(d.lineage_chain) ? d.lineage_chain : null }
}

export function LineageSection({ chain, manual, selfName, failedGen, title, subtitle, openSignal, onChainUpdated, onEditingChange, colors: colorsProp, canEdit: canEditProp, lockedMessage: lockedProp, onSubmit }: {
  chain: FamilyChain | null | undefined
  /** אבות שהוזנו ידנית (lineage_manual) — מצורפים לתצוגה כמו בכרטסת. */
  manual?: string[] | null
  selfName: string
  /** הדור שהבדיקה קבעה כשגוי — מסומן באדום. חסר = מהשרת (באזור האישי). */
  failedGen?: number | null
  title?: string
  subtitle?: string
  /** כל שינוי בערך (מספר עולה) פותח את התיקון — לכפתורים מחוץ לרכיב. */
  openSignal?: number
  onChainUpdated?: (chain: FamilyChain) => void
  onEditingChange?: (editing: boolean) => void
  /** צבעים מוכנים (קישור התיקון). חסר = נטען מהאזור האישי. */
  colors?: GenColors
  /** האם מותר לתקן (קישור התיקון). חסר = מהשרת. */
  canEdit?: boolean
  lockedMessage?: string | null
  /** שליחה מותאמת (קישור התיקון). חסר = האזור האישי. */
  onSubmit?: (chain: FamilyChain) => Promise<FamilySaveAnswer>
}) {
  const [editing, setEditingRaw] = useState(false)
  const [result, setResult] = useState<LineageResult | null>(null)
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(false)
  const [lockedNow, setLockedNow] = useState<string | null>(null)
  const setEditing = setEditingRaw

  // 🔴 15.12 — מהשרת: צבעים, הדור השגוי, והאם מותר לתקן. נטען מחדש בכל שינוי בשרשרת.
  const [remote, setRemote] = useState<{ colors: GenColors; canEdit: boolean; lockedMessage: string | null; failedGeneration: number | null } | null>(null)
  const chainKey = JSON.stringify(chain ?? null)
  const fromPortal = colorsProp === undefined
  useEffect(() => {
    if (!fromPortal) return
    let cancelled = false
    fetch('/api/portal/lineage-colors', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { colors?: GenColors; canEdit?: boolean; lockedMessage?: string; failedGeneration?: number | null } | null) => {
        if (cancelled) return
        // ⚠️ כשל בטעינה = מציגים כרגיל (השרת אוכף ממילא בשמירה), רק בלי צבעים
        if (!d) { setRemote(r => r ?? { colors: {}, canEdit: true, lockedMessage: null, failedGeneration: null }); return }
        setRemote({
          colors: d.colors ?? {},
          // ⚠️ תשובה ישנה בלי השדה = מותר (השרת אוכף ממילא בשמירה)
          canEdit: d.canEdit !== false,
          lockedMessage: d.lockedMessage ?? null,
          failedGeneration: Number.isInteger(d.failedGeneration) ? (d.failedGeneration as number) : null,
        })
      })
      .catch(() => { if (!cancelled) setRemote(r => r ?? { colors: {}, canEdit: true, lockedMessage: null, failedGeneration: null }) })
    return () => { cancelled = true }
  }, [chainKey, fromPortal])
  // ⚠️ עד שידוע אם מותר לתקן — בלי כפתור ובלי הודעת נעילה (אחרת הכפתור מהבהב למשפחה מאושרת)
  const ready = !fromPortal || canEditProp !== undefined || remote !== null

  const colors = colorsProp ?? remote?.colors ?? null
  const canEdit = !lockedNow && (canEditProp ?? remote?.canEdit ?? true)
  const lockedMessage = lockedNow ?? lockedProp ?? remote?.lockedMessage ?? null
  const failed = failedGen !== undefined ? failedGen : (remote?.failedGeneration ?? null)

  // פתיחה מבחוץ: כל ערך חדש של openSignal פותח את התיקון. עדכון בזמן הרינדור
  // (ולא ב-effect) — הדפוס של React ל"מצב שנגזר משינוי ב-prop".
  const [seenSignal, setSeenSignal] = useState(openSignal ?? 0)
  if ((openSignal ?? 0) !== seenSignal) {
    setSeenSignal(openSignal ?? 0)
    if (openSignal && (canEdit || !ready)) { setEditingRaw(true); setSent(false) }
  }
  useEffect(() => { onEditingChange?.(editing) }, [editing, onEditingChange])

  const gens = stairsOf(chain, manual, failed, colors)
  const names = displayChain(chain ?? null, null)
  // ⚠️ לבורר נטענים רק האבות, בלי הנרשם (האחרון): אחרת הוא נטען כ"אב" ומוסיף את עצמו שוב
  const prefill = prefillForBuilder(names).map(c => ({ name: c.name, relation: rel(c.relation) }))

  const send = async () => {
    setErr('')
    const anc = (result?.ancestors ?? []).filter(a => a.name?.trim())
    if (anc.length === 0) { setErr('יש להשלים את שרשרת הדורות לפני השליחה'); return }
    if (!result?.valid) { setErr('יש להשלים את השרשרת עד אליכם, כולל "הוסף אותי" וסימון בן או חתן'); return }
    setSending(true)
    try {
      const selfRel = result.selfRelation ?? null
      // ⚠️ כשהנרשם סימן "זה אני" הדור האחרון באבות הוא הוא, ולכן לא מוסיפים אותו שוב
      // (כמו בהרשמה). הוספה כפולה הזיזה אותו דור אחד למטה ושיבשה את כל הספירה.
      const next: FamilyChain = [
        { generation: 1, name: 'רבינו החתם סופר', relation: null },
        ...anc.map((a, i) => ({ generation: i + 2, name: a.name, relation: a.relation })),
        ...(!result.selfIsExisting && selfRel && selfName.trim() ? [{ generation: anc.length + 2, name: selfName, relation: selfRel }] : []),
      ]
      const d = await (onSubmit ?? portalSubmit)(next)
      if (d.locked) {
        // נעול בינתיים (למשל אושר באמצע): סוגרים את העורך, ההסבר מוצג במקום הכפתור
        setLockedNow(d.error ?? 'סדר הדורות נעול לשינוי')
        setEditing(false)
        return
      }
      if (d.error) { setErr(d.tooFew ? (d.message ?? d.error ?? tooFewMessage(anc.length + 1)) : d.error); return }
      if (Array.isArray(d.lineage_chain)) onChainUpdated?.(d.lineage_chain)
      setSent(true)
      setEditing(false)
    } catch {
      setErr('שגיאת רשת, נסו שוב')
    } finally {
      setSending(false)
    }
  }

  if (!editing) {
    return (
      <>
        {sent && <p className={s.fixok} role="status">התיקון נקלט במערכת ועבר לבדיקת המשרד.</p>}
        <LineageStairs gens={gens} framed title={title} subtitle={subtitle} action={
          !ready ? null : canEdit ? (
            <button type="button" className={s.fixcta} onClick={() => { setSent(false); setEditing(true) }}>
              <GitBranch size={16} aria-hidden="true" />{gens.length ? 'תיקון סדר הדורות' : 'הוספת סדר הדורות'}
            </button>
          ) : (
            // 🔴 15.12 — משפחה מאושרת: סדר הדורות נעול. אותו נוסח בכל המסכים (lib/familyLineageEdit).
            <span className={s.fixlock}><Lock size={14} aria-hidden="true" />{lockedMessage ?? 'סדר הדורות נעול לשינוי'}</span>
          )
        } />
      </>
    )
  }

  return (
    <div className={s.fixwrap}>
      <div className={s.fixhead}>
        <h2>{title ?? 'סדר הדורות'}: תיקון</h2>
        <p>טענו את הסדר הרשום היום. מחקו את הדור שממנו הטעות מתחילה, ובחרו משם את הדורות הנכונים מתוך הרשימה המאושרת.</p>
      </div>
      <LineageBuilder selfName={selfName} onChange={setResult} prefillChain={prefill.length ? prefill : null} />
      {err && <p className={s.fixerr} role="alert">{err}</p>}
      <div className={s.fixbar}>
        <button type="button" className={s.fixsend} onClick={send} disabled={sending || !result?.valid}>
          {sending ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <GitBranch size={16} aria-hidden="true" />}
          שליחת התיקון
        </button>
        <button type="button" className={s.fixcancel} onClick={() => { setEditing(false); setErr('') }} disabled={sending}>ביטול</button>
      </div>
    </div>
  )
}
