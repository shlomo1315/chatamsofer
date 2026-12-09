// טעינה אוטומטית של תבנית "גיליון החתם סופר" בגיליון חדש, ואלמנטים מוכנים לפאנל העורך.

const DEFAULT_NAME = 'גיליון החתם סופר'

interface TemplateLike { name: string }
interface IssueLike { body_html?: string | null; intro?: string | null }

// גיליון חדש = אין בו עדיין גוף שמור ואין פתיח ישן. גיליון עם תוכן לעולם לא נדרס.
// פתיח שנוצר בטופס (כולל פסקת ההיכלות האוטומטית) לא הופך גיליון ל"לא חדש": התבנית נטענת והפתיח משולב בה.
export function isNewIssue(issue: IssueLike): boolean {
  return !issue.body_html?.trim()
}

// פסקאות ההיכלות שנוצרות אוטומטית (heichalotParagraph). בתבנית כבר יש פסקת היכלות שכתבתם, ולכן לא מכפילים.
const AUTO_HEICHALOT = /^(ראו זה חדש! מצורף הקובץ החדש "היכלות"|לטובת חובבי תורת משה צירפנו שוב את קובץ החודשי היכלות)/

/** גוף התבנית לגיליון חדש: פתיח שנכתב בטופס (אם יש) בראש, ואחריו התבנית. */
export function templateBodyForIssue(templateHtml: string, intro?: string | null): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const extra = (intro ?? '').trim().split(/\n{2,}/).map(p => p.trim()).filter(p => p && !AUTO_HEICHALOT.test(p))
  return extra.map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('') + templateHtml
}

// התבנית שנטענת כברירת מחדל: זו ששמה מכיל "גיליון החתם סופר" (הראשונה ברשימה היא העדכנית ביותר).
// בלי התאמה בשם לא טוענים כלום, כדי לא לדרוס גיליון בתבנית אקראית.
// עותק (נוצר בכפתור "שכפול התבנית") לא תופס את מקום המקור, גם כשהוא חדש יותר.
export const COPY_SUFFIX = ' - עותק'
export function pickDefaultTemplate<T extends TemplateLike>(templates: T[]): T | null {
  const named = templates.filter(t => t.name.includes(DEFAULT_NAME))
  return named.find(t => !t.name.includes(COPY_SUFFIX.trim())) ?? named[0] ?? null
}

/** שם פנוי לעותק: "X - עותק", ואם תפוס "X - עותק 2" וכן הלאה. */
export function copyName(name: string, taken: string[]): string {
  const base = `${name.replace(/ - עותק( \d+)?$/, '')}${COPY_SUFFIX}`
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base} ${n}`)) n++
  return `${base} ${n}`
}

// התוכן בעורך ריק (אין טקסט, תמונה או קו מפריד).
export function isBlankHtml(html: string): boolean {
  return html.replace(/<[^>]+>|&nbsp;|\s/g, '') === '' && !/<(img|hr)\b/i.test(html)
}

export interface Snippet { key: string; label: string; html: string }

export const HEADING_SNIPPETS: Snippet[] = [
  { key: 'h1', label: 'כותרת ראשית', html: '<h1>כותרת ראשית</h1>' },
  { key: 'h2', label: 'כותרת', html: '<h2>כותרת</h2>' },
  { key: 'h3', label: 'כותרת משנה', html: '<h3>כותרת משנה</h3>' },
]

export const TEXT_SNIPPETS: Snippet[] = [
  { key: 'p', label: 'פסקה', html: '<p>כתבו כאן את הטקסט</p>' },
  { key: 'quote', label: 'ציטוט', html: '<blockquote>ציטוט</blockquote><p><br></p>' },
  { key: 'ul', label: 'רשימה', html: '<ul><li>פריט ראשון</li><li>פריט שני</li></ul><p><br></p>' },
  { key: 'ol', label: 'רשימה ממוספרת', html: '<ol><li>פריט ראשון</li><li>פריט שני</li></ol><p><br></p>' },
  { key: 'hr', label: 'קו מפריד', html: '<hr><p><br></p>' },
]

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// תמונה לגוף המייל: כתובת מלאה ורוחב מוגבל, כדי שתעבוד בתוכנות מייל.
export function imageHtml(src: string): string {
  return `<img src="${esc(src)}" alt="" style="display:block;width:100%;max-width:100%;height:auto;margin:0 auto 14px;"><p><br></p>`
}
