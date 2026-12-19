// חלוקת הש"ס — יומן האירועים (shas_events): ההיסטוריה של כל נרשם, לשונית "פעילות" ומצב הערוצים.
// נכתב רק מכאן ומ-lib/shas/data.ts, ששלושת הערוצים (טלפון, נדרים, מסך הניהול) עוברים דרכו.
// 🔴 כתיבה ליומן לא מפילה אף פעולה: כשל נרשם ללוג בלבד. הרישום והדפים חשובים מההיסטוריה.
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/fetchAllRows'
import type { ShasEventKind, ShasEventSource } from './eventText'

export type { ShasEventKind, ShasEventSource }

export interface ShasEvent {
  id: string
  learner_id: string
  commitment_id: string | null
  kind: ShasEventKind
  source: ShasEventSource
  actor: string | null
  details: Record<string, unknown>
  created_at: string
}

export interface NewShasEvent {
  learnerId: string
  commitmentId?: string | null
  kind: ShasEventKind
  source: ShasEventSource
  actor?: string | null
  details?: Record<string, unknown>
}

const EVENT_COLS = 'id, learner_id, commitment_id, kind, source, actor, details, created_at'

/** מי ביצע, לפי הערוץ (כשאין איש צוות). */
export const sourceActor = (source: ShasEventSource): string | null =>
  source === 'phone' ? 'טלפון' : source === 'nedarim' ? 'נדרים פלוס' : null

export async function logShasEvent(db: SupabaseClient, ev: NewShasEvent): Promise<void> {
  try {
    const { error } = await db.from('shas_events').insert({
      learner_id: ev.learnerId,
      commitment_id: ev.commitmentId ?? null,
      kind: ev.kind,
      source: ev.source,
      actor: (ev.actor ?? sourceActor(ev.source))?.slice(0, 120) ?? null,
      details: ev.details ?? {},
    })
    if (error) console.error('[shas] כתיבה ליומן נכשלה:', ev.kind, error.message)
  } catch (e) {
    console.error('[shas] כתיבה ליומן נכשלה:', ev.kind, e instanceof Error ? e.message : e)
  }
}

/** כל האירועים של נרשם, מהחדש לישן. */
export async function learnerEvents(db: SupabaseClient, learnerId: string): Promise<ShasEvent[]> {
  const { rows, error } = await fetchAllRows<ShasEvent>((a, b) => db.from('shas_events').select(EVENT_COLS)
    .eq('learner_id', learnerId).order('created_at', { ascending: false }).order('id').range(a, b))
  if (error) throw new Error(`[shas] שליפת יומן הנרשם נכשלה: ${error}`)
  return rows
}

/** כל האירועים מאז תאריך, מהחדש לישן (לשונית "פעילות" ומצב הערוצים). */
export async function recentEvents(db: SupabaseClient, sinceIso: string): Promise<ShasEvent[]> {
  const { rows, error } = await fetchAllRows<ShasEvent>((a, b) => db.from('shas_events').select(EVENT_COLS)
    .gte('created_at', sinceIso).order('created_at', { ascending: false }).order('id').range(a, b))
  if (error) throw new Error(`[shas] שליפת היומן נכשלה: ${error}`)
  return rows
}

/** כמה כניסות כושלות רצופות היו ללומד מאז תאריך (כניסה מוצלחת מאפסת). לנעילה בנדרים. */
export async function failedLoginsSince(db: SupabaseClient, learnerId: string, sinceIso: string): Promise<number> {
  const { data } = await db.from('shas_events').select('details, created_at')
    .eq('learner_id', learnerId).eq('kind', 'login').gte('created_at', sinceIso)
    .order('created_at', { ascending: false }).limit(20)
  let n = 0
  for (const r of (data ?? []) as { details: Record<string, unknown> | null }[]) {
    if (r.details?.ok === true) break
    n++
  }
  return n
}
