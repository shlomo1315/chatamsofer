import LineageChainView, { chainEditCss, type ChainViewGen } from './LineageChainView'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 התצוגה של סדר הדורות בכל המסכים מחוץ לכרטסת — דרך LineageChainView,
// אותו רכיב שהכרטסת בניהול מציגה בו (מוקאפ lineage-card-v2).
//
// כל מסך שמציג שרשרת משתמש בה: האזור האישי, טפסי הבקשות (לידה, הלוואה, סיוע
// רפואי), הבורר ברישום ובתיקון (LineageBuilder), קישור התיקון, והחלוניות בניהול.
// השרשרת עצמה תמיד מ-displayChain.
//
// ⚠️ (15.12, שלמה) "תעשה אחידות מלאה בכל המערכת" — שינוי עיצוב נעשה
// ב-LineageChainView בלבד. הרכיב הזה רק שומר על ה-props הקיימים של המסכים.
// ⚠️ בלי color הדור ניטרלי: הצבע מחושב מול הקובץ המאושר בשרת.
// ─────────────────────────────────────────────────────────────────────────────
export interface StairGen extends ChainViewGen {
  color?: 'green' | 'orange' | 'red'
}

// title: כותרת קטנה מעל המשפט (למשל "אילן היוחסין" באזור האישי).
// subtitle: הסבר בשורת המקרא.
// action: כפתור בראש התצוגה (למשל "תיקון סדר הדורות").
// children: תוכן בתוך כרטיס הרשימה, מתחת לשורות.
// editing: מצב עריכה (הבורר והעורך) — הרשימה בלבד, עם שדות וכפתורים בשורה.
// framed: נשאר לתאימות — המסגרת תמיד אותה מסגרת של הכרטסת.
export default function LineageStairs({ gens, action, title, subtitle, children, editing, markSelf = true }: {
  gens: StairGen[]
  /** 🔴 15.12 (שלמה): הדור האחרון הוא הנרשם — מודגש, "הנרשם · הכרטסת הזאת". */
  markSelf?: boolean
  framed?: boolean
  action?: React.ReactNode
  title?: string
  subtitle?: string
  children?: React.ReactNode
  editing?: boolean
}) {
  return (
    <LineageChainView gens={gens} markSelf={markSelf} title={title} hint={subtitle} action={action} editing={editing}>
      {children}
    </LineageChainView>
  )
}

/** מחלקות הכפתורים בקצה השורה — לשימוש ב-trailing, כדי שכל המסכים ייראו אותו דבר. */
export const stairBtn = chainEditCss
