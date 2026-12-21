import { normalizeDesign, type MailDesign } from '../gilyonotDesign'

// סימון קמפיין "בסגנון הגיליון" (ההסבר ב-lib/newsletter/gilyonStyle.ts).
// בלי תלויות שרת, כדי שגם המסך בדפדפן יוכל לזהות את הסגנון.

const MARK = 'gilyon'

export interface GilyonMarker { id: string; type: typeof MARK; design: MailDesign }

/** העיצוב של קמפיין בסגנון הגיליון, או null לקמפיין רגיל. */
export function gilyonDesignOf(c: { content_mode?: string | null; content?: unknown }): MailDesign | null {
  if (c.content_mode !== 'html' || !Array.isArray(c.content)) return null
  const m = c.content.find(b => !!b && typeof b === 'object' && (b as { type?: unknown }).type === MARK) as GilyonMarker | undefined
  return m ? normalizeDesign(m.design) : null
}

/** תוכן ה-content שמסמן קמפיין בסגנון הגיליון. */
export function gilyonContent(design: unknown): GilyonMarker[] {
  return [{ id: 'gilyon-style', type: MARK, design: normalizeDesign(design) }]
}
