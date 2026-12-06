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
// sending = יצא לספק (MyFax) וממתין לאישור מסירה; כשל סופי מחזיר ל-pending עם lastError.
export type FaxRequestStatus = 'pending' | 'sending' | 'sent'
// phone_sent = נשלח מהשלוחה ונרשם רק למעקב המסירה (אם ייכשל, יופיע כאן כממתין).
export type FaxRequestReason = 'register_only' | 'send_failed' | 'phone_sent'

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
  /** אישור מסירה מהספק (או "סימון נשלח" ידני). */
  sentAt: string | null
  /** 06.12 — מתי הפקס נמסר לספק לשליחה. ⚠️ חסר בבקשות שנשמרו לפני השדה. */
  dispatchedAt?: string | null
  faxCode?: string | null
  lastError?: string | null
  attempts?: number
  lastAttemptAt?: string | null
}

/** תקציר לטבלת הנרשמים: מצב, שעה להצגה, מספר הפקס והשגיאה האחרונה. */
export interface FaxSummary {
  status: FaxRequestStatus
  at: string | null
  fax: string
  error: string | null
}

// ⚠️ השעה לפי המצב: נשלח = אישור המסירה; בשליחה = היציאה לספק; ממתין = הניסיון האחרון.
// נפילה-לאחור לבקשות ישנות שאין בהן dispatchedAt.
export function faxSummary(r: FaxRequest): FaxSummary {
  const at = r.status === 'sent' ? (r.sentAt ?? r.dispatchedAt ?? null)
    : r.status === 'sending' ? (r.dispatchedAt ?? r.lastAttemptAt ?? r.requestedAt)
      : (r.lastAttemptAt ?? r.requestedAt)
  return { status: r.status, at: at ?? null, fax: r.fax, error: r.status === 'pending' ? (r.lastError ?? null) : null }
}

/**
 * מצמיד לכל שורה את מצב הפקס שלה לפי beneficiary_id.
 * 🔴 שליפה אחת לכל החלוקה, לא לכל שורה (6,000 שורות).
 */
export async function attachFaxStatus<T extends { beneficiary_id?: string | null }>(
  db: SupabaseClient, distId: string, rows: T[],
): Promise<(T & { fax_status: FaxSummary | null })[]> {
  let byBen = new Map<string, FaxSummary>()
  try {
    byBen = new Map((await listFaxRequests(db, distId)).map(r => [r.beneficiaryId, faxSummary(r)]))
  } catch (e) {
    // ⚠️ תקלה כאן לא מפילה את רשימת הנרשמים — רק העמודה נשארת ריקה.
    console.error('[holiday-fax] attachFaxStatus failed', e)
  }
  return rows.map(r => ({ ...r, fax_status: (r.beneficiary_id && byBen.get(r.beneficiary_id)) || null }))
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
  req: Omit<FaxRequest, 'requestedAt' | 'status' | 'sentAt' | 'faxCode' | 'lastError' | 'attempts'>,
  faxCode?: string,
): Promise<boolean> {
  const now = new Date().toISOString()
  const full: FaxRequest = {
    ...req, requestedAt: now, status: faxCode ? 'sending' : 'pending', sentAt: null,
    faxCode: faxCode ?? null, lastError: null, attempts: faxCode ? 1 : 0,
    dispatchedAt: faxCode ? now : null,
  }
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

const ORDER: Record<FaxRequestStatus, number> = { pending: 0, sending: 1, sent: 2 }

/** ממתינות קודם, אחריהן בשליחה, ובתוך כל קבוצה הישנה ראשונה. */
export async function listFaxRequests(db: SupabaseClient, distId: string): Promise<FaxRequest[]> {
  const { data } = await db.from('app_settings').select('value').like('key', `${reqPrefix(distId)}%`)
  const rows = ((data ?? []) as { value: string }[]).map(r => parse(r.value)).filter((r): r is FaxRequest => !!r)
  return rows.sort((a, b) =>
    (ORDER[a.status] ?? 0) - (ORDER[b.status] ?? 0) || a.requestedAt.localeCompare(b.requestedAt))
}

async function patchFaxRequest(
  db: SupabaseClient, distId: string, benId: string, patch: (r: FaxRequest) => Partial<FaxRequest>,
): Promise<boolean> {
  const req = await getFaxRequest(db, distId, benId)
  if (!req) return false
  const now = new Date().toISOString()
  const { error } = await db.from('app_settings')
    .upsert({ key: reqKey(distId, benId), value: JSON.stringify({ ...req, ...patch(req) }), updated_at: now }, { onConflict: 'key' })
  return !error
}

export function markFaxRequestSent(db: SupabaseClient, distId: string, benId: string): Promise<boolean> {
  const now = new Date().toISOString()
  // בלי יציאה קודמת לספק (טכנוליין / סימון ידני) — זמן היציאה הוא עכשיו.
  return patchFaxRequest(db, distId, benId, r => ({
    status: 'sent', sentAt: now, dispatchedAt: r.dispatchedAt ?? now, lastError: null,
  }))
}

/** יצא לספק עם קוד מעקב — ממתין לאישור מסירה. */
export function markFaxRequestSending(db: SupabaseClient, distId: string, benId: string, faxCode: string): Promise<boolean> {
  return patchFaxRequest(db, distId, benId, r => ({
    status: 'sending', faxCode, lastError: null, attempts: (r.attempts ?? 0) + 1, dispatchedAt: new Date().toISOString(),
  }))
}

/** כשל (בשליחה או במסירה): חוזר לממתינים עם הסיבה. */
export function markFaxRequestFailed(
  db: SupabaseClient, distId: string, benId: string, error: string, countAttempt: boolean,
): Promise<boolean> {
  return patchFaxRequest(db, distId, benId, r => ({
    status: 'pending', faxCode: null, dispatchedAt: null, lastError: error.slice(0, 200), lastAttemptAt: new Date().toISOString(),
    attempts: (r.attempts ?? 0) + (countAttempt ? 1 : 0),
  }))
}
