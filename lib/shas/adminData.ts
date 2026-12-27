// חלוקת הש"ס — שליפות למסך הניהול (צד שרת בלבד, לקוח השירות).
// ⚠️ fetchAllRows בכל רשימה: תקרת 1,000 השורות של Supabase חותכת בשקט.
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { activeCommitments, commitmentLabel, sortCommitments, type ShasCommitment, type ShasCycle, type ShasLearner } from './data'

export const LEARNER_LIST_COLS =
  'id, id_number, full_name, phone, city, name_audio, city_audio, name_transcript, city_transcript, source, is_test, notes, created_at, updated_at'

export type AdminCommitment = Pick<ShasCommitment, 'id' | 'tractate' | 'from_daf' | 'to_daf' | 'source' | 'created_at' | 'learner_id'> & { label: string }

export type AdminLearner = Omit<ShasLearner, 'name_audio' | 'city_audio'> & {
  has_name_audio: boolean
  has_city_audio: boolean
  commitments: AdminCommitment[]
  /** 27.12: הרישום הושלם = יש לו דפים במחזור הזה (בכל סבב). מי שרק מילא פרטים אינו נספר כנרשם. */
  complete: boolean
}

export const toAdminCommitment = (c: ShasCommitment): AdminCommitment => ({
  id: c.id, tractate: c.tractate, from_daf: c.from_daf, to_daf: c.to_daf,
  source: c.source, created_at: c.created_at, learner_id: c.learner_id, label: commitmentLabel(c),
})

/** 🔴 כשל בשליפה זורק: רשימה חלקית נראית תקינה לגמרי, ועדיף מסך שגיאה. */
export async function allLearners(db: SupabaseClient): Promise<ShasLearner[]> {
  const { rows, error } = await fetchAllRows<ShasLearner>((a, b) => db.from('shas_learners').select(LEARNER_LIST_COLS)
    .order('created_at', { ascending: false }).order('id').range(a, b))
  if (error) throw new Error(`[shas] שליפת לומדים נכשלה: ${error}`)
  return rows
}

/** מי שיש לו דפים בסבב קודם של אותו מחזור. בסבב הראשון אין מה לשלוף. */
async function earlierRoundLearners(db: SupabaseClient, cycle: ShasCycle): Promise<Set<string>> {
  if (cycle.current_round <= 1) return new Set()
  const { rows, error } = await fetchAllRows<{ learner_id: string }>((a, b) => db.from('shas_commitments').select('learner_id')
    .eq('cycle_id', cycle.id).lt('round', cycle.current_round).is('cancelled_at', null).order('id').range(a, b))
  if (error) throw new Error(`[shas] שליפת סבבים קודמים נכשלה: ${error}`)
  return new Set(rows.map((r) => r.learner_id))
}

/** כל הלומדים עם ההתחייבויות הפעילות שלהם בסבב הנוכחי. מפתחות ההקלטה לא נשלחים לדפדפן — רק האם יש. */
export async function learnersWithCommitments(db: SupabaseClient, cycle: ShasCycle):
  Promise<{ learners: AdminLearner[]; commitments: ShasCommitment[] }> {
  const [learners, active, earlier] = await Promise.all([allLearners(db), activeCommitments(db, cycle), earlierRoundLearners(db, cycle)])
  if (active.error) throw new Error(`[shas] שליפת התחייבויות נכשלה: ${active.error}`)
  const commitments = active.rows
  const by = new Map<string, ShasCommitment[]>()
  for (const c of commitments) by.set(c.learner_id, [...(by.get(c.learner_id) ?? []), c])
  return {
    commitments,
    learners: learners.map(({ name_audio, city_audio, ...l }) => ({
      ...l,
      has_name_audio: !!name_audio,
      has_city_audio: !!city_audio,
      commitments: sortCommitments(by.get(l.id) ?? []).map(toAdminCommitment),
      complete: by.has(l.id) || earlier.has(l.id),
    })),
  }
}
