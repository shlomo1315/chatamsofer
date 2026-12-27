// חלוקת הש"ס — מחיקת נרשם אחד ממסך הניהול (צד שרת בלבד).
// ההתחייבויות והיומן נמחקים איתו (on delete cascade), ולכן הדפים מתפנים והת"ז יכולה להירשם מחדש.
import type { SupabaseClient } from '@supabase/supabase-js'

export type DeleteLearnerResult =
  | { ok: true; name: string | null; isTest: boolean; commitments: number; recordings: number }
  | { ok: false; reason: 'not_found' | 'error' }

const CALL_FILE = /^(shas\/calls\/[\w-]+)\/[\w-]+\.mp3$/

/** תיקיות השיחה של ההקלטות. רק shas/calls/<שיחה> — לעולם לא תיקייה רחבה יותר. */
export function callFolders(paths: (string | null | undefined)[]): string[] {
  return [...new Set(paths.map((p) => CALL_FILE.exec(p ?? '')?.[1]).filter((f): f is string => !!f))]
}

export async function deleteLearner(db: SupabaseClient, id: string): Promise<DeleteLearnerResult> {
  const { data: l, error: readErr } = await db.from('shas_learners')
    .select('id, full_name, is_test, name_audio, city_audio').eq('id', id).maybeSingle()
  if (readErr) { console.error('[shas] קריאת נרשם למחיקה נכשלה:', readErr.message); return { ok: false, reason: 'error' } }
  if (!l) return { ok: false, reason: 'not_found' }
  const { count } = await db.from('shas_commitments').select('id', { count: 'exact', head: true })
    .eq('learner_id', id).is('cancelled_at', null)

  const { error } = await db.from('shas_learners').delete().eq('id', id)
  if (error) { console.error('[shas] מחיקת נרשם נכשלה:', error.message); return { ok: false, reason: 'error' } }

  // ההקלטות: כל קובצי השיחה, כולל ניסיונות הקלטה קודמים (best-effort — הנרשם כבר נמחק)
  let recordings = 0
  for (const folder of callFolders([l.name_audio, l.city_audio])) {
    const { data: files, error: listErr } = await db.storage.from('documents').list(folder, { limit: 100 })
    if (listErr) { console.error('[shas] רשימת הקלטות למחיקה נכשלה:', listErr.message); continue }
    const keys = (files ?? []).map((f) => `${folder}/${f.name}`)
    if (!keys.length) continue
    const { error: rmErr } = await db.storage.from('documents').remove(keys)
    if (rmErr) console.error('[shas] מחיקת הקלטות נרשם נכשלה:', rmErr.message)
    else recordings += keys.length
  }
  return { ok: true, name: l.full_name, isTest: l.is_test, commitments: count ?? 0, recordings }
}
