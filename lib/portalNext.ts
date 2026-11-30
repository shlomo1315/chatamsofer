// ─── חזרה מהכניסה הראשית לטופס שממנו הגיעו ───────────────────────────────────
// טופס הסיוע שולח צאצא רשום לכניסה הראשית (/?next=/medical). אחרי כניסה מוצלחת
// חוזרים לטופס, והוא ממולא מהכרטיס לפי העוגייה. רק נתיבים מהרשימה, כדי שלא יהיה open redirect.

const ALLOWED = ['/medical', '/aid/widows'] as const
export type PortalNext = (typeof ALLOWED)[number]

export function sanitizePortalNext(raw: string | null | undefined): PortalNext | null {
  return (ALLOWED as readonly string[]).includes(raw ?? '') ? (raw as PortalNext) : null
}

/** הקישור לכניסה הראשית מטופס הסיוע. */
export const portalLoginHref = (next: PortalNext) => `/?next=${encodeURIComponent(next)}`

/** "אין לי כניסה": חזרה לטופס ישר לשלב המילוי, בלי שאלת הפתיחה. */
export const skipLoginHref = (next: PortalNext) => `${next}?gate=form`
export const isSkipLogin = (gate: string | string[] | undefined) => gate === 'form'
