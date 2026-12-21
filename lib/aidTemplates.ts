// 🔴 16.12.2026 (שלמה): תבניות ההודעה למבקש (הכפתורים מעל תיבת ההודעה) — דינמיות:
// מוסיפים, עורכים ומוחקים מהמסך. נשמרות ב-app_settings כ-JSON (⚠️ עמודת text — חובה JSON.stringify).
export interface AidTemplate { label: string; text: string }

export const AID_TEMPLATES_KEY = 'aid_applicant_templates'
export const AID_TEMPLATES_MAX = 30
export const AID_TEMPLATE_LABEL_MAX = 40
export const AID_TEMPLATE_TEXT_MAX = 2000

// 🔴 16.12.2026 (שלמה): תבנית שנוספה — גם לרשימה שכבר נשמרה (פעם אחת, SEED_KEY בנתיב התבניות).
export const LAST_YEAR_TEMPLATE: AidTemplate = {
  label: 'הגשה בשנה האחרונה',
  text: 'שימו לב, הגשתם כבר בקשה בשנה האחרונה. אין אפשרות להגיש בקשה נוספת בשנה זו.',
}
export const AID_TEMPLATES_SEED_KEY = 'aid_applicant_templates_seed_last_year'

/** הוספת תבנית לרשימה שמורה אם אין בה תבנית באותו שם. */
export const withTemplate = (list: AidTemplate[], t: AidTemplate) =>
  list.some(x => x.label === t.label) ? list : cleanAidTemplates([...list, t])

export const DEFAULT_AID_TEMPLATES: AidTemplate[] = [
  { label: 'חסר מסמך', text: 'כדי שנוכל להמשיך בטיפול בבקשה, חסר לנו: ' },
  { label: 'פרטי בנק לא ברורים', text: 'פרטי חשבון הבנק שמסרתם אינם ברורים. נבקש לשלוח צילום צ׳ק מבוטל או אישור ניהול חשבון.' },
  { label: 'הבקשה בטיפול', text: 'בקשתכם התקבלה ונמצאת בטיפול. נעדכן אתכם בהקדם.' },
  LAST_YEAR_TEMPLATE,
]

/** ניקוי רשימה שהגיעה מהלקוח: תווית וטקסט חובה, בלי כפילות תווית, עד 30. */
export function cleanAidTemplates(raw: unknown): AidTemplate[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: AidTemplate[] = []
  for (const t of raw) {
    const o = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>
    const label = String(o.label ?? '').replace(/\s+/g, ' ').trim().slice(0, AID_TEMPLATE_LABEL_MAX)
    const text = String(o.text ?? '').replace(/\r\n/g, '\n').trim().slice(0, AID_TEMPLATE_TEXT_MAX)
    if (!label || !text || seen.has(label)) continue
    seen.add(label)
    out.push({ label, text })
    if (out.length >= AID_TEMPLATES_MAX) break
  }
  return out
}

/** קריאת הערך השמור. לא נשמר מעולם (null) → ברירת המחדל; רשימה ריקה שנשמרה נשארת ריקה. */
export function parseAidTemplates(value: string | null | undefined): AidTemplate[] {
  if (value == null || value === '') return DEFAULT_AID_TEMPLATES
  try { return cleanAidTemplates(JSON.parse(value)) } catch { return DEFAULT_AID_TEMPLATES }
}

/** הוספת תבנית להודעה: תיבה ריקה → התבנית; אחרת בשורה חדשה בסוף. */
export const appendTemplate = (cur: string, text: string) => (cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${text}` : text)

// 🔴 21.12.2026 (שלמה): שטאנצים לנוסח מייל האישור (חלונית "אישור הבקשה") — רשימה נפרדת, אותו מנגנון.
export const AID_APPROVAL_TEMPLATES_KEY = 'aid_approval_templates'
export const DEFAULT_AID_APPROVAL_TEMPLATES: AidTemplate[] = [
  { label: 'העברה לבנק', text: 'הסכום יועבר לחשבון הבנק שמסרתם בימים הקרובים.' },
  { label: 'אחרי אישור חשבון', text: 'ההעברה תבוצע לאחר קבלת צילום צ׳ק מבוטל או אישור ניהול חשבון.' },
  { label: 'אישור קבלה', text: 'נבקש לאשר במייל חוזר את קבלת הסכום.' },
]
