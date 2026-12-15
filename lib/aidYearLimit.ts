import type { SupabaseClient } from '@supabase/supabase-js'

// 🔴 13.12.2026 (שלמה): אין הגשת בקשת סיוע חדשה פחות משנה מהבקשה הקודמת של אותו מספר זהות.
// נבדק בשרת בכל הגשה, ובטופס מוצג מראש כחלונית למי שמחובר לאזור האישי.

export interface AidYearBlock {
  /** תאריך הבקשה הקודמת (ISO) */
  last: string
  /** מהתאריך הזה אפשר להגיש שוב (ISO) */
  next: string
  requestNo: number | null
}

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
  return { last: new Date(lastIso).toISOString(), next: next.toISOString(), requestNo }
}

export function yearBlockMessage(b: AidYearBlock): string {
  return `כבר הוגשה בקשת סיוע עבור מספר הזהות הזה בתאריך ${fmt(b.last)}${b.requestNo ? ` (בקשה מס' ${b.requestNo})` : ''}. `
    + `לא ניתן להגיש בקשה חדשה לפני שעברה שנה מהבקשה הקודמת. ניתן יהיה להגיש בקשה חדשה החל מ-${fmt(b.next)}.`
}

export function formatAidDate(iso: string): string { return fmt(iso) }

function idVariants(id: string): string[] {
  if (!/^\d+$/.test(id)) return [id]
  const bare = id.replace(/^0+/, '')
  return [...new Set([id, bare, bare.padStart(9, '0')])].filter(Boolean)
}

/** הבקשה האחרונה של מספר הזהות (כמבקש) בשנה האחרונה. כשל בבדיקה ⇒ לא חוסם. */
export async function findAidYearBlock(db: SupabaseClient, idNumber: string, now = new Date()): Promise<AidYearBlock | null> {
  const id = String(idNumber ?? '').trim()
  if (id.length < 5) return null
  const since = new Date(now)
  since.setFullYear(since.getFullYear() - 1)
  try {
    const { data, error } = await db.from('financial_aid_requests')
      .select('created_at, request_no')
      // אותו מספר עם או בלי אפס מוביל (012345678 / 12345678) — אותו אדם
      .in('applicant_id_number', idVariants(id))
      .gt('created_at', since.toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
    if (error || !data?.length) return null
    const row = data[0] as { created_at: string; request_no?: number | null }
    return yearBlock(row.created_at, row.request_no ?? null, now)
  } catch {
    return null
  }
}
