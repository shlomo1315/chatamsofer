import type { SupabaseClient } from '@supabase/supabase-js'

// ─────────────────────────────────────────────────────────────────────────────
// בקשות שובר בפקס שלא נשלחו מיד (שלוחת מקש 5).
//
// כשהפקס לא נשלח (טכנוליין לא תומכת / כשל) או כשהמתג על "רישום בלבד", הבקשה
// נשמרת כאן והמתקשר שומע "בקשתכם נרשמה ונחזור אליכם". המשרד שולח משם.
//
// ⚠️ נשמר ב-app_settings (אין טבלה ייעודית), בקשה אחת לכל משפחה בחלוקה:
// בקשה חוזרת דורסת את הקודמת ומאפסת את הסטטוס.
// 🔴 ת"ז לא נשמרת בכלל: רק שלוש ספרות אחרונות להצגה.
// ─────────────────────────────────────────────────────────────────────────────

export type FaxMode = 'auto' | 'register'
export type FaxRequestStatus = 'pending' | 'sent'
export type FaxRequestReason = 'register_only' | 'send_failed'

export interface FaxRequest {
  distributionId: string
  beneficiaryId: string
  recipientId: string
  familyName: string
  idLast3: string
  fax: string
  center: string
  requestedAt: string
  status: FaxRequestStatus
  reason: FaxRequestReason
  sentAt: string | null
}

const modeKey = (distId: string) => `holiday_fax_mode:${distId}`
const reqPrefix = (distId: string) => `holiday_fax_req:${distId}:`
const reqKey = (distId: string, benId: string) => `${reqPrefix(distId)}${benId}`

/** ברירת מחדל: שליחה אוטומטית (ואם נכשלה, נרשמת בקשה). */
export async function getFaxMode(db: SupabaseClient, distId: string): Promise<FaxMode> {
  const { data } = await db.from('app_settings').select('value').eq('key', modeKey(distId)).maybeSingle()
  return (data as { value?: string } | null)?.value === 'register' ? 'register' : 'auto'
}

export async function setFaxMode(db: SupabaseClient, distId: string, mode: FaxMode): Promise<boolean> {
  const { error } = await db.from('app_settings')
    .upsert({ key: modeKey(distId), value: mode, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  return !error
}

export async function saveFaxRequest(
  db: SupabaseClient,
  req: Omit<FaxRequest, 'requestedAt' | 'status' | 'sentAt'>,
): Promise<boolean> {
  const now = new Date().toISOString()
  const full: FaxRequest = { ...req, requestedAt: now, status: 'pending', sentAt: null }
  const { error } = await db.from('app_settings')
    .upsert({ key: reqKey(req.distributionId, req.beneficiaryId), value: JSON.stringify(full), updated_at: now }, { onConflict: 'key' })
  return !error
}

const parse = (value: string | null | undefined): FaxRequest | null => {
  try { return value ? JSON.parse(value) as FaxRequest : null } catch { return null }
}

export async function getFaxRequest(db: SupabaseClient, distId: string, benId: string): Promise<FaxRequest | null> {
  const { data } = await db.from('app_settings').select('value').eq('key', reqKey(distId, benId)).maybeSingle()
  return parse((data as { value?: string } | null)?.value)
}

/** ממתינות קודם, ובתוכן הישנה ראשונה. */
export async function listFaxRequests(db: SupabaseClient, distId: string): Promise<FaxRequest[]> {
  const { data } = await db.from('app_settings').select('value').like('key', `${reqPrefix(distId)}%`)
  const rows = ((data ?? []) as { value: string }[]).map(r => parse(r.value)).filter((r): r is FaxRequest => !!r)
  return rows.sort((a, b) =>
    (a.status === b.status ? 0 : a.status === 'pending' ? -1 : 1) || a.requestedAt.localeCompare(b.requestedAt))
}

export async function markFaxRequestSent(db: SupabaseClient, distId: string, benId: string): Promise<boolean> {
  const req = await getFaxRequest(db, distId, benId)
  if (!req) return false
  const now = new Date().toISOString()
  const { error } = await db.from('app_settings')
    .upsert({ key: reqKey(distId, benId), value: JSON.stringify({ ...req, status: 'sent', sentAt: now }), updated_at: now }, { onConflict: 'key' })
  return !error
}
