import s from './LineageRuler.module.css'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 15.12 — סרגל הדורות של עץ הדורות (מוקאפ v6 שאושר), בראש כל תצוגה של סדר דורות.
//
// שלמה (15.12): "בכל מקום יהיה את סדר הדורות המעודכן והאחיד", "בעיצוב ובסגנון
// שעשינו עכשיו", "הצבעים של כל דור לפי הסטטוס שלו". לכן כל דור בסרגל צבוע לפי
// הסטטוס שלו: ירוק מאושר · כתום ממתין · אדום נדחה/חריג. בלי צבע (לא חושב) = כחול כהה.
// הדור האחרון בשרשרת הוא הנרשם, ומוצג כמו "אתה כאן" בעץ.
// ─────────────────────────────────────────────────────────────────────────────

export type RulerColor = 'green' | 'orange' | 'red'
export interface RulerGen { generation: number; name: string; color?: RulerColor }

// 🔴 15.12 (שלמה): כל אחד מוצג עד הדור שלו בלבד — בלי "מתוך 12" ובלי עיגולים ריקים אחריו.
// אין תקרה: גם 14–15 דורות מוצגים כולם.
const CLS: Record<RulerColor, string> = { green: s.s1, orange: s.s0, red: s.s2 }

/** התווית שמתחת לעיגול: 🔴 15.12 (שלמה) השם המלא, בלי לקצץ (רק התואר בתחילתו יורד). */
export function rulerLabel(name: string): string {
  const n = name.trim()
  if (/החתם סופר/.test(n) && !/ומרת|אשת/.test(n)) return 'החתם סופר'
  return n.replace(/^(מרן|רבי|הרב|הרה"ג|הגה"צ)\s+/, '').trim()
}

export default function LineageRuler({ gens, status }: {
  gens: RulerGen[]
  /** סטטוס המשפחה לתווית בצד (למשל "בדיקה מעמיקה"). */
  status?: { label: string; tone: 'ok' | 'wait' | 'no' } | null
}) {
  const sorted = [...gens].filter(g => g.generation >= 1).sort((a, b) => a.generation - b.generation)
  if (!sorted.length) return null
  const self = sorted[sorted.length - 1]
  const maxg = self.generation
  // עמודה לכל דור, ברוחב סביר גם כשיש מעט דורות.
  const cols = { gridTemplateColumns: `repeat(${maxg},minmax(0,1fr))`, maxWidth: `${maxg * 120}px` }
  const byGen = new Map(sorted.map(g => [g.generation, g]))
  const below = Math.max(0, self.generation - 1)
  const items = []
  for (let k = 1; k <= maxg; k++) {
    const g = byGen.get(k)
    if (g && g !== self) {
      items.push(
        <li key={k} className={g.color ? CLS[g.color] : s.sn} title={`דור ${k} · ${g.name}`}>
          <span className={s.c}>{k}</span><small><bdi>{rulerLabel(g.name)}</bdi></small>
        </li>,
      )
    } else if (g) {
      const prev = byGen.get(k - 1)
      items.push(
        <li key={k} className={`${s.cur}${prev?.color === 'green' ? ` ${s.ok}` : ''}`} aria-current="step" title={`דור ${k} · ${g.name}`}>
          <span className={s.c}>{k}</span><small><bdi>{rulerLabel(g.name)}</bdi></small>
        </li>,
      )
    } else {
      items.push(<li key={k} className={s.none}><span className={s.c}>{k}</span><small>—</small></li>)
    }
  }
  return (
    <div className={s.elev} dir="rtl">
      <div className={s.eh}>
        <span className={s.k}>הנרשם בדור</span>
        <b className={s.big}>{self.generation}</b>
        <span className={s.of}>{below} דורות מתחת לחתם סופר</span>
        <span className={s.sp} />
        {status && <span className={`${s.zn} ${s[status.tone]}`}>{status.label}</span>}
      </div>
      <ol data-ruler="" className={s.steps} style={cols}>{items}</ol>
      {maxg >= 2 && (
        <div className={s.zones} style={cols}>
          <span className={s.z1} style={{ gridColumn: `2/${Math.min(maxg, 5) + 1}` }}>{maxg >= 5 ? 'דורות 2–5' : `דורות 2–${maxg}`} · הקובץ המאושר</span>
          {maxg >= 6 && <span className={s.z2} style={{ gridColumn: `6/${maxg + 1}` }}>{maxg === 6 ? 'דור 6' : `דורות 6–${maxg}`} · מאשרים בעץ</span>}
        </div>
      )}
    </div>
  )
}
