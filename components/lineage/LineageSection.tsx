'use client'
// ─────────────────────────────────────────────────────────────────────────────
// 🔴 סדר הדורות של משפחה — תצוגה ותיקון, במקום אחד לכל המסכים של המשפחה.
//
// (02.12, בקשת שלמה) "בכל מקום ייראה אותו דבר ויעבוד אותו דבר". עד היום:
//   • האזור האישי — רשימה משלו, ו"לתקן" פתח שדות טקסט חופשיים לכל דור.
//   • טפסי לידה והלוואה (LineageCheckCard) — צ'יפים, ותיקון בבורר.
//   • הרישום וקישור התיקון — הבורר, עם ציר צבעוני משלו.
// עכשיו: התצוגה תמיד LineageStairs (העיצוב של הכרטסת בניהול), והתיקון תמיד
// LineageBuilder — בחירה מהרשימה המאושרת, טעון מראש בשרשרת הרשומה. השליחה
// תמיד ל-/api/portal/lineage-fix במצב chain, כמו בקישור התיקון.
//
// ⚠️ שינוי בנראות או בהתנהגות — כאן, ב-LineageStairs או ב-LineageBuilder בלבד.
// מסך שמצייר שרשרת בעצמו חוזר לבעיה.
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useState } from 'react'
import { GitBranch, Loader2 } from 'lucide-react'
import s from '@/app/admin/beneficiaries/[id]/LineageChainChips.module.css'
import LineageStairs, { type StairGen } from './LineageStairs'
import { LineageBuilder, type LineageResult } from './LineageBuilder'
import { displayChain } from '@/lib/lineageDisplayChain'
import { prefillForBuilder } from '@/lib/lineageBuilderChain'
import { rel } from '@/lib/lineageChainEdit'
import { tooFewMessage } from '@/lib/minGenerations'

export type FamilyChain = { generation: number; name: string; relation?: 'son' | 'son_in_law' | null }[]

/** שורות התצוגה מהשרשרת השמורה — דרך displayChain, כמו בכל המסכים. */
// 🔴 15.12 (שלמה: "תצבע גם אצל המשפחות, חייב שיהיה אחיד לכולם") — colors: צבע כל דור מהשרת,
// אותו חישוב כמו בניהול (/api/portal/lineage-colors). הדור שנכשל בבדיקה תמיד אדום.
export function stairsOf(chain: FamilyChain | null | undefined, manual?: string[] | null, failedGen?: number | null, colors?: Record<number, 'green' | 'orange' | 'red'> | null): StairGen[] {
  return displayChain(chain ?? null, null, manual ?? null).map(c => ({
    generation: c.generation,
    name: c.name,
    relation: c.relation ?? null,
    color: failedGen != null && c.generation === failedGen ? 'red' as const : (colors?.[c.generation] ?? undefined),
  }))
}

export function LineageSection({ chain, manual, selfName, failedGen, title, subtitle, openSignal, onChainUpdated, onEditingChange }: {
  chain: FamilyChain | null | undefined
  /** אבות שהוזנו ידנית (lineage_manual) — מצורפים לתצוגה כמו בכרטסת. */
  manual?: string[] | null
  selfName: string
  /** הדור שהבדיקה קבעה כשגוי — מסומן באדום. */
  failedGen?: number | null
  title?: string
  subtitle?: string
  /** כל שינוי בערך (מספר עולה) פותח את התיקון — לכפתורים מחוץ לרכיב. */
  openSignal?: number
  onChainUpdated?: (chain: FamilyChain) => void
  onEditingChange?: (editing: boolean) => void
}) {
  const [editing, setEditingRaw] = useState(false)
  const [result, setResult] = useState<LineageResult | null>(null)
  const [sending, setSending] = useState(false)
  const [err, setErr] = useState('')
  const [sent, setSent] = useState(false)
  const setEditing = setEditingRaw

  // פתיחה מבחוץ: כל ערך חדש של openSignal פותח את התיקון. עדכון בזמן הרינדור
  // (ולא ב-effect) — הדפוס של React ל"מצב שנגזר משינוי ב-prop".
  const [seenSignal, setSeenSignal] = useState(openSignal ?? 0)
  if ((openSignal ?? 0) !== seenSignal) {
    setSeenSignal(openSignal ?? 0)
    if (openSignal) { setEditingRaw(true); setSent(false) }
  }
  useEffect(() => { onEditingChange?.(editing) }, [editing, onEditingChange])

  // 🔴 15.12 — צבעי הדורות של המשפחה, מחושבים מחדש בכל שינוי בשרשרת
  const [colors, setColors] = useState<Record<number, 'green' | 'orange' | 'red'> | null>(null)
  const chainKey = JSON.stringify(chain ?? null)
  useEffect(() => {
    let cancelled = false
    fetch('/api/portal/lineage-colors', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { colors?: Record<number, 'green' | 'orange' | 'red'> } | null) => { if (!cancelled && d?.colors) setColors(d.colors) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [chainKey])
  const gens = stairsOf(chain, manual, failedGen, colors)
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
      const next = [
        { generation: 1, name: 'רבינו החתם סופר', relation: null as 'son' | 'son_in_law' | null },
        ...anc.map((a, i) => ({ generation: i + 2, name: a.name, relation: a.relation })),
        ...(!result.selfIsExisting && selfRel && selfName.trim() ? [{ generation: anc.length + 2, name: selfName, relation: selfRel }] : []),
      ]
      const res = await fetch('/api/portal/lineage-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain: next }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(d.error ?? 'שליחת התיקון נכשלה'); return }
      if (Array.isArray(d.lineage_chain)) onChainUpdated?.(d.lineage_chain)
      if (d.tooFew) { setErr(d.message ?? tooFewMessage(anc.length + 1)); return }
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
        {sent && <p className={s.fixok} role="status">התיקון נשלח ונקלט, ועבר לבדיקת המשרד.</p>}
        <LineageStairs gens={gens} framed title={title} subtitle={subtitle} action={
          <button type="button" className={s.fixcta} onClick={() => { setSent(false); setEditing(true) }}>
            <GitBranch size={16} aria-hidden="true" />{gens.length ? 'תיקון סדר הדורות' : 'הוספת סדר הדורות'}
          </button>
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
