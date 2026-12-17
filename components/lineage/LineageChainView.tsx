import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import v from './LineageChainView.module.css'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 — "סדר הדורות": התצוגה האחת בכל המערכת.
//
// שלמה (15.12): "תעשה אחידות מלאה בכל המערכת" — כל הצגה של סדר הדורות נראית
// בדיוק כמו החלק העליון של הכרטסת (מוקאפ lineage-card-v2 שאושר):
//   • "משפחה זו הינה דור N למרן החתם סופר זיע"א" / "להלן סדר הדורות:"
//   • מקרא הצבעים · הסרגל · "הדורות, מלמעלה למטה"
//   • כל דור בצבע הסטטוס שלו, הנרשם מסומן "הנרשם · הכרטסת הזאת"
// הכרטסת בניהול (LineageCardView) מציגה דרך הרכיב הזה, וכל שאר המסכים דרך
// LineageStairs שעוטף אותו. שינוי עיצוב נעשה כאן בלבד.
//
// ⚠️ משפחות רואות רק את החלק הזה. העץ ומפת המשפחה (שחושפים משפחות אחרות)
// נמצאים בכרטסת בלבד, ומגיעים לכאן רק כ-aside/after מהכרטסת.
// ⚠️ בלי color הדור ניטרלי (כחול כהה, בלי תווית סטטוס): הצבע מחושב בשרת מול
// הקובץ המאושר, וצביעה בלי חישוב הייתה מציגה סטטוס שלא נבדק.
// ─────────────────────────────────────────────────────────────────────────────

export type ChainColor = 'green' | 'orange' | 'red'

export interface ChainViewGen {
  generation: number
  name: string
  relation?: string | null
  color?: ChainColor | null
  /** סטטוס הצומת — רק כדי להבחין "נדחה" מ"חריג" באדום. */
  status?: string | null
  /** תגית קצרה ליד השם (למשל "זה אתם", "ממתין לאימות"). */
  badge?: string
  /** כפתורים בקצה השורה (בבורר ובעורך). */
  trailing?: ReactNode
  /** במקום השם — שדה עריכה (בעורך). */
  nameNode?: ReactNode
  /** מתחת לשם (בעורך: "הוספת דור כאן"). */
  below?: ReactNode
  /** הדגשת שורה שדורשת טיפול (מקום ריק). */
  warn?: boolean
}

type Tone = 'ok' | 'wait' | 'no' | 'n'
const toneOf = (g: ChainViewGen): Tone => g.color === 'green' ? 'ok' : g.color === 'orange' ? 'wait' : g.color === 'red' ? 'no' : 'n'
const T: Record<Tone, string> = { ok: v.tok, wait: v.twait, no: v.tno, n: v.tn }
const C: Record<Tone, string> = { ok: v.cok, wait: v.cwait, no: v.cno, n: '' }
const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ')
const labelOf = (g: ChainViewGen, t: Tone) => t === 'ok' ? 'מאושר' : t === 'wait' ? 'ממתין' : t === 'no' ? (g.status === 'rejected' ? 'נדחה' : 'חריג') : null

/** שם מלא בלי התואר שבתחילתו; החתם סופר — "מרן החתם סופר". */
export const fullName = (n: string) => /^מרן החתם סופר/.test(n.trim())
  ? 'מרן החתם סופר'
  : n.trim().replace(/^(מרן|רבי|הרב|הרה"ג|הגה"צ)\s+/, '')

const SELF_TAG = 'הנרשם · הכרטסת הזאת'

export default function LineageChainView({
  gens, markSelf = true, onPick, onContext, selectedGen, title, hint, action, aside, after, editing, className, children,
}: {
  /** קליק ימני על דור (בכרטסת: תפריט אשר/דחה/החזר לממתין). */
  onContext?: (generation: number, e: MouseEvent) => void
  gens: ChainViewGen[]
  /** הדור האחרון הוא הנרשם — מודגש, "הנרשם · הכרטסת הזאת". */
  markSelf?: boolean
  /** לחיצה על דור (בכרטסת: פותחת את העץ באותו דור). בלי = תצוגה בלבד. */
  onPick?: (generation: number) => void
  /** הדור המסומן. חסר = הנרשם. null = אף אחד. */
  selectedGen?: number | null
  /** כותרת קטנה מעל המשפט (למשל "אילן היוחסין" באזור האישי). */
  title?: string
  /** הסבר בשורת המקרא (בכרטסת: "לחיצה על דור פותחת את העץ"). */
  hint?: string
  /** כפתור בראש התצוגה (למשל "תיקון סדר הדורות"). */
  action?: ReactNode
  /** עמודה ליד הרשימה (בכרטסת בלבד: העץ). */
  aside?: ReactNode
  /** אחרי הרשימה (בכרטסת בלבד: מפת המשפחה). */
  after?: ReactNode
  /** מצב עריכה (הבורר והעורך): הרשימה בלבד, עם שדות וכפתורים בשורה. */
  editing?: boolean
  className?: string
  /** תוכן בתוך כרטיס הרשימה, מתחת לשורות. */
  children?: ReactNode
}) {
  const sorted = [...gens].sort((a, b) => a.generation - b.generation)
  const last = sorted.length ? sorted[sorted.length - 1] : null
  const selfGen = last?.generation ?? 0
  const selfOn = markSelf && sorted.length > 1
  const selected = selectedGen !== undefined ? selectedGen : (selfOn ? selfGen : null)
  const hasColor = sorted.some(g => g.color)
  const isMe = (i: number) => selfOn && i === sorted.length - 1

  const rows = sorted.map((g, i) => {
    const t = toneOf(g), me = isMe(i), label = labelOf(g, t)
    const cls = cx(v.row, v[t], me && v.self, !me && selected === g.generation && v.sel, g.warn && v.warn)
    const body = (
      <>
        <span className={cx(v.gd, v.num)}>{g.generation}</span>
        <span>
          {g.nameNode ?? <span className={cx(v.rowNm, T[t])}>{fullName(g.name)}</span>}
          {me && <><br /><span className={v.tagMe}>{SELF_TAG}</span></>}
        </span>
        <span className={v.chips}>
          {g.relation === 'son_in_law' && <span className={cx(v.chip, v.claw)}>חתן</span>}
          {g.badge && <span className={cx(v.chip, v.cbadge)}>{g.badge}</span>}
          {label && <span className={cx(v.chip, C[t])}>{label}</span>}
          {g.trailing}
        </span>
        {g.below && <div className={v.below}>{g.below}</div>}
      </>
    )
    return onPick
      ? <button key={`${g.generation}-${i}`} data-row="" type="button" className={cls} onClick={() => onPick(g.generation)}
          onContextMenu={onContext ? e => onContext(g.generation, e) : undefined}>{body}</button>
      : <div key={`${g.generation}-${i}`} data-row="" className={cls}>{body}</div>
  })

  const list = (
    <section className={cx(v.card, v.lst)}>
      <h3 className={v.h3}>הדורות, מלמעלה למטה</h3>
      {rows}
      {children}
    </section>
  )

  if (editing) return <div className={cx(v.lc, v.ed, className)} dir="rtl">{list}</div>

  const ruler = (
    <div className={v.ruler} style={{ gridTemplateColumns: `repeat(${sorted.length},minmax(0,1fr))`, maxWidth: sorted.length * 130 } as CSSProperties}>
      {sorted.map((g, i) => {
        const t = toneOf(g), me = isMe(i)
        const cls = cx(v.rs, v[t], me && v.self, selected === g.generation && v.sel)
        const body = (
          <>
            <span className={cx(v.dot, v.num)}>{g.generation}</span>
            <span className={cx(v.rnm, T[t])}>{fullName(g.name)}</span>
            {me && <span className={v.tagMe}>{SELF_TAG}</span>}
          </>
        )
        return onPick
          ? <button key={`${g.generation}-${i}`} type="button" title={`${g.name} · לחצו לפתיחת העץ בדור ${g.generation}`} className={cls} onClick={() => onPick(g.generation)}
              onContextMenu={onContext ? e => onContext(g.generation, e) : undefined}>{body}</button>
          : <div key={`${g.generation}-${i}`} title={`דור ${g.generation} · ${g.name}`} className={cls}>{body}</div>
      })}
    </div>
  )

  return (
    <div className={cx(v.lc, className)} dir="rtl">
      <section className={cx(v.card, v.sec)}>
        <div className={v.head}>
          <div className={v.headTxt}>
            {title && <h2 className={v.eyebrow}>{title}</h2>}
            {last ? (
              <>
                <p className={v.lead}>
                  {selfOn ? 'משפחה זו הינה ' : 'סדר הדורות עד '}<b>דור {selfGen}</b> למרן החתם סופר זיע&quot;א
                </p>
                <p className={v.sub}>להלן סדר הדורות:</p>
              </>
            ) : <p className={v.lead}>עדיין לא נרשם סדר דורות.</p>}
          </div>
          {action && <div className={v.act}>{action}</div>}
        </div>
        {(hasColor || hint) && (
          <div className={v.legend}>
            {hasColor && (
              <>
                <span><i style={{ background: 'var(--ok)' }} />מאושר</span>
                <span><i style={{ background: 'var(--wait)' }} />ממתין לאישור</span>
                <span><i style={{ background: 'var(--no)' }} />נדחה / חריג</span>
              </>
            )}
            {hint && <span className={v.hint}>{hint}</span>}
          </div>
        )}
        {last && ruler}
      </section>
      {last && (aside ? <div className={v.duo}>{list}{aside}</div> : list)}
      {after}
    </div>
  )
}

/** מחלקות הכפתורים והשדות בשורת עריכה — כדי שכל המסכים ייראו אותו דבר. */
export const chainEditCss = {
  base: v.tbtn,
  input: v.nmin,
  add: v.addhere,
  del: `${v.tbtn} ${v.del}`,
  pick: (selected: boolean, needed: boolean) => `${v.tbtn}${selected ? ` ${v.sel}` : ''}${needed ? ` ${v.need}` : ''}`,
}

/** מחלקות התיקון אצל המשפחה (LineageSection). */
export const chainFixCss = {
  fixcta: v.fixcta, fixlock: v.fixlock, fixok: v.fixok, fixwrap: v.fixwrap, fixhead: v.fixhead,
  fixbar: v.fixbar, fixsend: v.fixsend, fixcancel: v.fixcancel, fixerr: v.fixerr,
}
