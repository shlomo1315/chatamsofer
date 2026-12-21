import type { SupabaseClient } from '@supabase/supabase-js'

// 🔴 13.12.2026 (שלמה): אין הגשת בקשת סיוע חדשה פחות משנה מהבקשה הקודמת של אותו מספר זהות.
// 🔴 21.12.2026 (שלמה): בקשה פעילה (עוד לא אושרה/נדחתה) חוסמת תמיד, בלי קשר לתאריך —
//   "כבר קיימת בקשה פעילה". בקשה שהוכרעה חוסמת שנה מיום **ההגשה** שלה.
// נבדק בשרת בכל הגשה, ובטופס מוצג מראש כחלונית למי שמחובר לאזור האישי.

export interface AidYearBlock {
  /** active — יש בקשה שממתינה לטיפול · year — הבקשה הקודמת הוכרעה לפני פחות משנה. חסר ⇒ year (גרסה ישנה) */
  kind?: 'active' | 'year'
  /** תאריך הבקשה הקודמת (ISO) */
  last: string
  /** מהתאריך הזה אפשר להגיש שוב (ISO) */
  next: string
  requestNo: number | null
}

/** סטטוסים סגורים — כל השאר (ממתין, בדיקה מעמיקה, בבירור, אצל המנהל) = בקשה פעילה */
const CLOSED = new Set(['approved', 'rejected'])

const fmt = (iso: string) => {
  const d = new Date(iso)
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`
}

/** שנה קלנדרית אחרי הבקשה הקודמת. 29.2 ⇒ 1.3 בשנה הבאה. */
export function nextAllowedDate(lastIso: string): Date {
  const d = new Date(lastIso)
  const n = new Date(d)
  n.setFullYear(d.getFullYear() + 1)
  return n
}

/** חסום אם הבקשה הקודמת הוגשה לפני פחות משנה. */
export function yearBlock(lastIso: string | null | undefined, requestNo: number | null = null, now = new Date()): AidYearBlock | null {
  if (!lastIso || Number.isNaN(new Date(lastIso).getTime())) return null
  const next = nextAllowedDate(lastIso)
  if (now >= next) return null
  return { kind: 'year', last: new Date(lastIso).toISOString(), next: next.toISOString(), requestNo }
}

export const AID_ACTIVE_TITLE = 'כבר קיימת בקשה פעילה במערכת'
export const AID_YEAR_TEXT = 'שימו לב, אין אפשרות להגיש בקשה נוספת בתוך שנה מהבקשה הקודמת.'

export function yearBlockMessage(b: AidYearBlock): string {
  if (b.kind === 'active') {
    return `${AID_ACTIVE_TITLE}, והיא ממתינה לטיפול${b.requestNo ? ` (בקשה מס' ${b.requestNo}, הוגשה בתאריך ${fmt(b.last)})` : ` (הוגשה בתאריך ${fmt(b.last)})`}. `
      + 'אין צורך להגיש בקשה נוספת. נעדכן אתכם במייל כשתתקבל החלטה.'
  }
  return `${AID_YEAR_TEXT} ניתן יהיה להגיש בקשה חדשה החל מ-${fmt(b.next)}.`
}

export function formatAidDate(iso: string): string { return fmt(iso) }

function idVariants(id: string): string[] {
  if (!/^\d+$/.test(id)) return [id]
  const bare = id.replace(/^0+/, '')
  return [...new Set([id, bare, bare.padStart(9, '0')])].filter(Boolean)
}

/** בקשה פעילה של מספר הזהות (כמבקש), או בקשה שהוכרעה בשנה האחרונה. כשל בבדיקה ⇒ לא חוסם. */
export async function findAidYearBlock(db: SupabaseClient, idNumber: string, now = new Date()): Promise<AidYearBlock | null> {
  const id = String(idNumber ?? '').trim()
  if (id.length < 5) return null
  try {
    const { data, error } = await db.from('financial_aid_requests')
      .select('created_at, request_no, status')
      // אותו מספר עם או בלי אפס מוביל (012345678 / 12345678) — אותו אדם
      .in('applicant_id_number', idVariants(id))
      .order('created_at', { ascending: false })
      .limit(50)
    if (error || !data?.length) return null
    const rows = data as { created_at: string; request_no?: number | null; status?: string | null }[]
    const active = rows.find(r => !CLOSED.has(String(r.status ?? '')) && !Number.isNaN(new Date(r.created_at).getTime()))
    if (active) {
      return { kind: 'active', last: new Date(active.created_at).toISOString(), next: nextAllowedDate(active.created_at).toISOString(), requestNo: active.request_no ?? null }
    }
    return yearBlock(rows[0].created_at, rows[0].request_no ?? null, now)
  } catch {
    return null
  }
}
