// שמות שמורים לקוויטל: מי שמתקשר שוב שומע את השמות ששלח בפעם הקודמת, ויכול לשלוח אותם בהקשה אחת.
//
// בקליטה (ingestKvitel) השמות נשמרים מיד, כי הם הגיעו כטקסט (אתר, טופס, מייל).
// 21.12 (שלמה): קוויטל שהוקלט בטלפון נקלט בלי שמות, והשמות מגיעים מתמלול שהמזכירות בודקת.
// לכן אצלו השמות נשמרים רק כשהמזכירות מאשרת את הבקשה (לבדיקה → ממתין), אחרי התיקון.
import type { SupabaseClient } from '@supabase/supabase-js'
import { personKey, type KvitelLineInput } from '@/lib/kvitel'
import { fetchByIds } from '@/lib/fetchByIds'

/** שורות לטבלת השמות השמורים: אותו אדם (שם + בן/בת + הורה) פעם אחת. */
export function savedNameRows(requesterId: string, lines: KvitelLineInput[], now = new Date().toISOString()) {
  const seen = new Set<string>()
  return lines.flatMap((l) => {
    if (!l.name?.trim() || !l.parentName?.trim()) return []
    const key = personKey(l)
    if (seen.has(key)) return []
    seen.add(key)
    return [{
      requester_id: requesterId, person_key: key, name: l.name, relation: l.relation,
      parent_name: l.parentName, request_type: l.requestType, request_note: l.requestNote ?? null, last_used_at: now,
    }]
  })
}

export async function upsertSavedNames(db: SupabaseClient, requesterId: string, lines: KvitelLineInput[]): Promise<boolean> {
  const rows = savedNameRows(requesterId, lines)
  if (!rows.length) return true
  const { error } = await db.from('kvitel_saved_names').upsert(rows, { onConflict: 'requester_id,person_key' })
  if (error) console.error('[kvitel] saved names upsert failed:', error.message)
  return !error
}

type LineRow = { request_id: string; name: string; relation: string; parent_name: string; request_type: string; request_note: string | null }

/**
 * אחרי אישור: השמות של בקשות טלפון שאושרו נשמרים לטלפון של הפונה. best-effort — כשל לא מבטל את האישור.
 * מחזיר כמה בקשות עודכנו.
 */
export async function saveNamesOfApprovedPhone(db: SupabaseClient, ids: string[]): Promise<number> {
  if (!ids.length) return 0
  try {
    const { rows: reqs } = await fetchByIds<{ id: string; requester_id: string | null }>(ids, (chunk) =>
      db.from('kvitel_requests').select('id, requester_id').in('id', chunk).eq('channel', 'phone').in('status', ['pending', 'done']))
    const withRequester = reqs.filter((r) => r.requester_id)
    if (!withRequester.length) return 0
    const { rows: lines } = await fetchByIds<LineRow>(withRequester.map((r) => r.id), (chunk) =>
      db.from('kvitel_request_lines').select('request_id, name, relation, parent_name, request_type, request_note')
        .in('request_id', chunk).order('position'))
    let saved = 0
    for (const r of withRequester) {
      const mine = lines.filter((l) => l.request_id === r.id).map((l) => ({
        name: l.name, relation: l.relation, parentName: l.parent_name, requestType: l.request_type, requestNote: l.request_note,
      }) as KvitelLineInput)
      if (mine.length && await upsertSavedNames(db, r.requester_id!, mine)) saved++
    }
    return saved
  } catch (e) {
    console.error('[kvitel] saving approved phone names failed:', e instanceof Error ? e.message : e)
    return 0
  }
}
