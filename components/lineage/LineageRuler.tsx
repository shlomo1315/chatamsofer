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

const MAXG = 12
const CLS: Record<RulerColor, string> = { green: s.s1, orange: s.s0, red: s.s2 }

/** שם קצר לתווית שמתחת לעיגול: בלי "רבי/מרת" ובלי האשה. */
export function rulerLabel(name: string): string {
  const n = name.trim()
  if (/החתם סופר/.test(n) && !/ומרת|אשת/.test(n)) return 'החתם סופר'
  const base = n.split(',')[0].trim()
  const head = base.replace(/^(רבי|הרב|מרת|הרה"ג|הגה"צ)\s+/, '')
  // זוג ("רבי יוסף ומרת אסתר שמחה גרוס") — שם הבעל ושם המשפחה: "יוסף גרוס", כמו בעץ
  if (head.includes(' ומרת ')) {
    const first = head.split(' ומרת ')[0].trim()
    const surname = base.split(/\s+/).pop() ?? ''
    return first.endsWith(surname) ? first : `${first} ${surname}`
  }
  return head
}

export default function LineageRuler({ gens, status }: {
  gens: RulerGen[]
  /** סטטוס המשפחה לתווית בצד (למשל "בדיקה מעמיקה"). */
  status?: { label: string; tone: 'ok' | 'wait' | 'no' } | null
}) {
  const sorted = [...gens].filter(g => g.generation >= 1).sort((a, b) => a.generation - b.generation)
  if (!sorted.length) return null
  const self = sorted[sorted.length - 1]
  const maxg = Math.max(MAXG, self.generation)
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
          <span className={s.c}>{k}</span><small>הנרשם</small>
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
        <span className={s.of}>מתוך {maxg} · {below} דורות מתחת לחתם סופר</span>
        <span className={s.sp} />
        {status && <span className={`${s.zn} ${s[status.tone]}`}>{status.label}</span>}
      </div>
      <ol data-ruler="" className={s.steps} style={maxg > MAXG ? { gridTemplateColumns: `repeat(${maxg},minmax(0,1fr))` } : undefined}>{items}</ol>
      <div className={s.zones} style={maxg > MAXG ? { gridTemplateColumns: `repeat(${maxg},minmax(0,1fr))` } : undefined}>
        <span className={s.z1}>דורות 2–5 · הקובץ המאושר</span>
        <span className={s.z2} style={maxg > MAXG ? { gridColumn: `6/${maxg + 1}` } : undefined}>דורות 6 ומטה · מאשרים בעץ</span>
      </div>
    </div>
  )
}
