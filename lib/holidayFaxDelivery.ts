import type { SupabaseClient } from '@supabase/supabase-js'
import { myfaxStatus } from '@/lib/fax/myfax'
import { listFaxRequests, markFaxRequestSent, markFaxRequestFailed } from '@/lib/holidayFaxRequests'

// ─────────────────────────────────────────────────────────────────────────────
// בדיקת מצב מסירה של פקסי שוברים שיצאו ל-MyFax ("בשליחה").
// משמש גם את הכפתור "בדיקת מצב מסירה" וגם את הבדיקה האוטומטית כל 5 דקות
// (instrumentation.ts), כדי שהסימון "נשלח לפקס" יופיע בלי שאיש ילחץ.
//
// ⚠️ בדיקה בלבד מול הספק — לא שולחת פקס. נמסר → "נשלח"; כשל סופי → חוזר
// לממתינים עם הסיבה (בלי שליחה חוזרת אוטומטית).
// ─────────────────────────────────────────────────────────────────────────────

export const STATUS_BATCH = 60

export interface DeliveryCheck { delivered: number; failed: number; waiting: number }

export async function checkFaxDeliveries(
  db: SupabaseClient, distId: string, limit = STATUS_BATCH,
): Promise<DeliveryCheck> {
  const all = await listFaxRequests(db, distId)
  const inFlight = all.filter(r => r.status === 'sending' && r.faxCode)
  let delivered = 0, failed = 0, waiting = 0
  for (const r of inFlight.slice(0, limit)) {
    const s = await myfaxStatus(r.faxCode as string)
    if (!s.ok) { waiting++; continue }
    if (s.result.state === 'sent') { await markFaxRequestSent(db, distId, r.beneficiaryId); delivered++ }
    else if (s.result.state === 'failed') { await markFaxRequestFailed(db, distId, r.beneficiaryId, s.result.error, false); failed++ }
    else waiting++
  }
  return { delivered, failed, waiting: waiting + Math.max(0, inFlight.length - limit) }
}

/** החלוקות שיש בהן לפחות פקס אחד "בשליחה" — שאילתה אחת על כל הבקשות. */
export async function distributionsWithFaxInFlight(db: SupabaseClient): Promise<string[]> {
  const { data, error } = await db.from('app_settings').select('key, value')
    .like('key', 'holiday_fax_req:%').like('value', '%"status":"sending"%')
  if (error) throw new Error(error.message)
  const ids = new Set<string>()
  for (const row of (data ?? []) as { key: string }[]) {
    const distId = row.key.split(':')[1]
    if (distId) ids.add(distId)
  }
  return [...ids]
}

/** הסבב האוטומטי: כל החלוקות שיש בהן פקס בשליחה. */
export async function checkAllFaxDeliveries(db: SupabaseClient): Promise<DeliveryCheck> {
  const total: DeliveryCheck = { delivered: 0, failed: 0, waiting: 0 }
  for (const distId of await distributionsWithFaxInFlight(db)) {
    const r = await checkFaxDeliveries(db, distId)
    total.delivered += r.delivered; total.failed += r.failed; total.waiting += r.waiting
  }
  return total
}
