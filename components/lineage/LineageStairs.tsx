import s from '@/app/admin/beneficiaries/[id]/LineageChainChips.module.css'
import LineageRuler from './LineageRuler'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 התצוגה היחידה של סדר הדורות — בעיצוב של LineageChainChips (הכרטסת בניהול).
//
// כל מסך שמציג שרשרת משתמש בה: האזור האישי, טפסי הבקשות (לידה, הלוואה, סיוע
// רפואי), הבורר ברישום ובתיקון (LineageBuilder), קישור התיקון, והחלוניות בניהול.
// השרשרת עצמה תמיד מ-displayChain.
//
// ⚠️ (02.12, בקשת שלמה) "בכל מקום ייראה אותו דבר ויעבוד אותו דבר". עד היום האזור
// האישי צייר רשימה משלו, כרטיס הבדיקה בטפסים הציג צ'יפים, והבורר ציר צבעוני —
// שלוש צורות לאותה שרשרת. שינוי עיצוב נעשה *כאן בלבד*.
//
// ⚠️ בלי color הכול ניטרלי: הצבע מחושב מול הקובץ המאושר בשרת, וצביעה בלי חישוב הייתה
// מציגה סטטוס שלא נבדק.
// ─────────────────────────────────────────────────────────────────────────────
export interface StairGen {
  generation: number
  name: string
  relation?: string | null
  /** סטטוס אישור — ירוק מאושר, כתום ממתין, אדום חריג. חסר = ניטרלי. */
  color?: 'green' | 'orange' | 'red'
  /** תגית קצרה ליד השם (למשל "זה אתם", "ממתין לאימות"). */
  badge?: string
  /** כפתורים בקצה השורה (בבורר: מחיקה, בחירת בן/חתן). */
  trailing?: React.ReactNode
  /** במקום השם — שדה עריכה (בעורך של המזכירות). */
  nameNode?: React.ReactNode
  /** מתחת לשורה (בעורך: "הוספת דור כאן"). */
  below?: React.ReactNode
  /** הדגשת שורה שדורשת טיפול (למשל מקום ריק). */
  warn?: boolean
}

const TONE = { green: '', orange: s.o, red: s.r } as const

const LABEL = { green: 'מאושרים', orange: 'ממתינים', red: 'נדחה / חריג' } as const
const VAR = { green: '--g', orange: '--o', red: '--r' } as const

/** אביו של הדור — שם הבעל בלבד, בלי האשה ובלי תוספות אחרי פסיק. */
const fatherOf = (name: string) => name.split(' ומרת')[0].split(',')[0]

// framed: כותרת עם מונים בראש ומקרא צבעים בתחתית, כמו בכרטסת המלאה.
// ⚠️ המונים והמקרא של הצבעים מוצגים רק כשיש צבעים, כדי לא להציג סטטוס שלא חושב.
// action: כפתור בכותרת (למשל "תיקון סדר הדורות").
// title/subtitle: כותרת אחרת לאותה מסגרת (למשל "אילן היוחסין" באזור האישי).
// children: תוכן בתוך המסגרת, מתחת לרשימה (בבורר: בחירת הדור הבא).
// editing: מצב עריכה — גובה שורה גמיש (שדות וכפתורים בשורה) וקו רציף לאורך הדורות.
export default function LineageStairs({ gens, framed, action, title, subtitle, children, editing, markSelf = true }: {
  gens: StairGen[]
  /** 🔴 15.12 (שלמה): הדור האחרון הוא הנרשם — מודגש, "הכרטסת הזאת". */
  markSelf?: boolean
  framed?: boolean
  action?: React.ReactNode
  title?: string
  subtitle?: string
  children?: React.ReactNode
  editing?: boolean
}) {
  const counts = (['green', 'orange', 'red'] as const).map((c) => ({ c, n: gens.filter((g) => g.color === c).length })).filter((x) => x.n > 0)
  const list = (
      <ol className={`${s.tree}${editing ? ` ${s.ed}` : ''}`}>
        {gens.map((g, i) => (
          <li key={`${g.generation}-${i}`} className={`${s.gen} ${g.color ? TONE[g.color] : s.n}${g.warn ? ` ${s.warnrow}` : ''}${markSelf && gens.length > 1 && i === gens.length - 1 ? ` ${s.self}` : ''}`} style={{ '--i': i } as React.CSSProperties}>
            <span className={s.dot}>{g.generation}</span>
            <div className={s.nodeWrap}>
              <div className={s.node} style={{ cursor: 'default' }}>
                <span className={s.txt}>
                  {g.nameNode ?? <span className={s.nm}>{g.name}</span>}
                  <span className={s.meta}>
                    {markSelf && gens.length > 1 && i === gens.length - 1 && <span className={s.selfTag}>הנרשם · הכרטסת הזאת</span>}
                    {g.relation === 'son_in_law' && <><span className={s.rel}>חתן</span><span className={s.sep} /></>}
                    {g.badge && <><span className={s.rel}>{g.badge}</span><span className={s.sep} /></>}
                    <span className={s.par}>{i > 0 ? `אביו: ${fatherOf(gens[i - 1].name)}` : 'ראש השושלת'}</span>
                  </span>
                </span>
                {g.trailing && <span className={s.trail}>{g.trailing}</span>}
              </div>
              {g.below}
            </div>
          </li>
        ))}
      </ol>
  )
  if (!framed) return <div className={`${s.root} ${s.ro}`}>{list}{children}</div>
  return (
    <div className={`${s.root} ${s.ro}`}>
      <div className={s.head}>
        <div>
          <h2>{title ?? 'סדר הדורות'}</h2>
          <p>{subtitle ?? 'כל דור מופיע מתחת לאביו.'}</p>
        </div>
        {action}
        <div className={s.tally}>
          <span><b>{gens.length}</b> דורות</span>
          {counts.map(({ c, n }) => <span key={c} style={{ '--c': `var(${VAR[c]})` } as React.CSSProperties}><i /><b>{n}</b> {LABEL[c]}</span>)}
        </div>
      </div>
      {/* 🔴 15.12 — סרגל הדורות של העץ (v6) בראש כל תצוגה מלאה */}
      {!editing && gens.length > 0 && <LineageRuler gens={gens} />}
      <div className={s.panel}>
        {gens.length > 0 ? list : <p className={s.none}>עדיין לא נרשם סדר דורות.</p>}
        {children}
        {counts.length > 0 && (
          <div className={s.foot}>
            <div className={s.legend}>
              <span><i style={{ '--c': 'var(--g)' } as React.CSSProperties} />מאושר</span>
              <span><i className={s.hollow} />ממתין לאישור</span>
              <span><i style={{ '--c': 'var(--r)' } as React.CSSProperties} />נדחה / חריג</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** מחלקות הכפתורים בקצה השורה — לשימוש ב-trailing, כדי שכל המסכים ייראו אותו דבר. */
export const stairBtn = {
  base: s.tbtn,
  /** שדה השם בעורך */
  input: s.nmin,
  /** "הוספת דור כאן" מתחת לשורה */
  add: s.addhere,
  del: `${s.tbtn} ${s.del}`,
  pick: (selected: boolean, needed: boolean) => `${s.tbtn}${selected ? ` ${s.sel}` : ''}${needed ? ` ${s.need}` : ''}`,
}
