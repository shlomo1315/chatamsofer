import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { learnersWithCommitments } from './adminData'
import type { ShasCycle } from './data'

const row = (learner_id: string, round: number) => ({ id: `${learner_id}${round}`, cycle_id: 'c', round, learner_id, tractate: 'shabbat', from_daf: 2, to_daf: 3, source: 'phone', created_at: '', cancelled_at: null })

function db(commitments: ReturnType<typeof row>[]) {
  const from = (table: string) => {
    let rows: Record<string, unknown>[] = table === 'shas_learners' ? ['A', 'B', 'C'].map((id) => ({ id })) : commitments
    const q = {
      select: () => q, order: () => q,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return q },
      lt: (k: string, v: number) => { rows = rows.filter((r) => (r[k] as number) < v); return q },
      is: (k: string, v: unknown) => { rows = rows.filter((r) => (r[k] ?? null) === v); return q },
      range: async (a: number, b: number) => ({ data: rows.slice(a, b + 1), error: null, count: rows.length }),
    }
    return q
  }
  return { from } as unknown as SupabaseClient
}
const cycle = (current_round: number) => ({ id: 'c', current_round }) as ShasCycle
const done = async (r: number, c: ReturnType<typeof row>[]) =>
  (await learnersWithCommitments(db(c), cycle(r))).learners.filter((l) => l.complete).map((l) => l.id)

describe('נרשם = מי שבחר דפים', () => {
  it('מי שרק מילא פרטים אינו נחשב', async () => expect(await done(1, [row('A', 1)])).toEqual(['A']))
  it('בסבב שני, מי שבחר בסבב הראשון עדיין נרשם', async () => expect(await done(2, [row('A', 1), row('B', 2)])).toEqual(['A', 'B']))
})
