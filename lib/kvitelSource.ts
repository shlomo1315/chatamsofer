import { DEPARTMENTS, departmentByEmail, type DepartmentKey } from '@/lib/departments'
import type { KvitelChannel } from '@/lib/kvitel'

// ─────────────────────────────────────────────────────────────────────────────
// "מקור" של בקשת קוויטל: מאיפה היא הגיעה.
//
// בקשת מייל: התיבה שאליה נשלח המייל (k@ קוויטלאך, y@ עזר יולדות, המשרד הראשי ועוד), כפי שנשמרה
// ב-inbound_emails בקליטה (to_email + department). הבקשה מקושרת למייל דרך source_ref = message_id.
// ערוצים אחרים: הערוץ עצמו. מייל שאין לו תיבה מזוהה מסומן "לא ידוע", כדי שיהיה אפשר לסנן ולספור אותם.
// ─────────────────────────────────────────────────────────────────────────────

export const UNKNOWN_SOURCE = 'לא ידוע'

const CHANNEL_SOURCE: Record<Exclude<KvitelChannel, 'email'>, string> = {
  web: 'טופס באתר', phone: 'שלוחת טלפון', nedarim: 'נדרים',
}

export interface MailSourceInput { to_email: string | null; department: string | null }

/** התיבה של מייל נכנס, בעברית. תיבה בלי הגדרה מוצגת ככתובת עצמה. */
export function mailboxLabel(m: MailSourceInput | null | undefined): string {
  if (!m) return UNKNOWN_SOURCE
  const byAddress = departmentByEmail(m.to_email)
  if (byAddress) return byAddress.label
  const dept = m.department && m.department in DEPARTMENTS ? DEPARTMENTS[m.department as DepartmentKey] : null
  if (dept) return dept.label
  const addr = (m.to_email ?? '').trim().toLowerCase()
  return addr || UNKNOWN_SOURCE
}

/** ה-message_id של המייל מתוך source_ref: בקשה שהתפצלה ממייל אחד מקבלת סיומת #2, #3. */
export const messageIdOf = (sourceRef: string | null | undefined): string | null => {
  const v = (sourceRef ?? '').replace(/#\d+$/, '').trim()
  return v || null
}

/** המקור לתצוגה ולסינון. mail = המייל שנמצא לבקשה (או null כשלא נמצא). */
export function kvitelSource(channel: KvitelChannel, mail: MailSourceInput | null | undefined): string {
  return channel === 'email' ? mailboxLabel(mail) : CHANNEL_SOURCE[channel]
}
