import { describe, it, expect, vi } from 'vitest'
import { mergedStatus } from './lineageMergeStatus'

// ─────────────────────────────────────────────────────────────────────────────
// סטטוס אחרי מיזוג ידני מ"עץ הדורות" (03.12): מאושר אם אחד מאושר, נדחה רק
// אם כולם נדחו, אחרת ממתין. ⚠️ רק כשנשלח statusRule — ברירת המחדל לא משתנה.
// ─────────────────────────────────────────────────────────────────────────────

type Row = { id: string; name: string; parent_id: string | null; generation: number; status: string; rejection_reason?: string | null }
const state: { rows: Record<string, Row> } = { rows: {} }

vi.mock('./lineageSync', () => ({
  getCachedLineageTree: async () => Object.values(state.rows).map(r => ({ ...r })),
}))

const { mergeWithCascade, undoMergeBatch } = await import('./lineageMerge')

function fakeDb() {
  const log: Record<string, unknown>[] = []
  const db = {
    from(table: string) {
      const st = { op: 'select', payload: undefined as unknown, filters: [] as [string, unknown][] }
      const run = () => {
        const id = st.filters.find(f => f[0] === 'id')?.[1] as string | undefined
        if (table === 'lineage_nodes') {
          if (st.op === 'select') return { data: id && state.rows[id] ? { ...state.rows[id] } : null, error: null }
          if (st.op === 'update') { if (id && state.rows[id]) Object.assign(state.rows[id], st.payload); return { data: [], error: null } }
          if (st.op === 'delete') {
            if (id && state.rows[id]) { delete state.rows[id]; return { data: [{ id }], error: null } }
            return { data: [], error: null }
          }
        }
        if (table === 'lineage_merge_log' && st.op === 'insert') { log.push(st.payload as Record<string, unknown>); return { data: null, error: null } }
        return { data: [], error: null }
      }
      const b: Record<string, unknown> = {}
      Object.assign(b, {
        select: () => b, in: () => b, is: () => b, order: () => b,
        eq: (c: string, v: unknown) => { st.filters.push([c, v]); return b },
        update: (p: unknown) => { st.op = 'update'; st.payload = p; return b },
        delete: () => { st.op = 'delete'; return b },
        insert: (p: unknown) => { st.op = 'insert'; st.payload = p; return b },
        maybeSingle: () => Promise.resolve(run()),
        then: (res: (v: unknown) => void, rej?: (e: unknown) => void) => Promise.resolve(run()).then(res, rej),
      })
      return b
    },
  }
  return { db, log }
}

function seed(keep: string, other: string, keepReason: string | null = null) {
  state.rows = {
    P: { id: 'P', name: 'רבי אביגדור בוימגרטן', parent_id: null, generation: 5, status: 'verified' },
    K: { id: 'K', name: 'רבי מאיר ורשנר', parent_id: 'P', generation: 6, status: keep, rejection_reason: keepReason },
    M: { id: 'M', name: 'רבי מאיר ישעיהו ורשנר', parent_id: 'P', generation: 6, status: other },
  }
}

async function merge(rule?: 'any-verified') {
  const { db, log } = fakeDb()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await mergeWithCascade(db as any, {
    keepId: 'K', mergeIds: ['M'], batchId: 'b1', cascadeUp: false, cascadeDown: false, skipRecalc: true, statusRule: rule,
  })
  return { db, log }
}

describe('mergedStatus', () => {
  it('אחד מאושר → מאושר', () => expect(mergedStatus(['rejected', 'pending', 'verified'])).toBe('verified'))
  it('אף אחד לא מאושר → ממתין', () => expect(mergedStatus(['rejected', 'pending'])).toBe('pending'))
  it('כולם נדחו → נדחה', () => expect(mergedStatus(['rejected', 'rejected'])).toBe('rejected'))
})

describe('mergeWithCascade עם statusRule', () => {
  it('שורד נדחה + ממתין → ממתין, וסיבת הדחייה נמחקת', async () => {
    seed('rejected', 'pending', 'כפילות')
    await merge('any-verified')
    expect(state.rows.K.status).toBe('pending')
    expect(state.rows.K.rejection_reason).toBeNull()
    expect(state.rows.M).toBeUndefined()
  })

  it('שורד נדחה + מאושר → מאושר', async () => {
    seed('rejected', 'verified', 'כפילות')
    await merge('any-verified')
    expect(state.rows.K.status).toBe('verified')
  })

  it('שניהם נדחו → נשאר נדחה', async () => {
    seed('rejected', 'rejected', 'כפילות')
    await merge('any-verified')
    expect(state.rows.K.status).toBe('rejected')
    expect(state.rows.K.rejection_reason).toBe('כפילות')
  })

  it('בלי הכלל — שורד נדחה נשאר נדחה (ברירת המחדל לא השתנתה)', async () => {
    seed('rejected', 'verified', 'כפילות')
    await merge()
    expect(state.rows.K.status).toBe('rejected')
  })

  it('הביטול מחזיר את הסטטוס ואת סיבת הדחייה של השורד', async () => {
    seed('rejected', 'pending', 'כפילות')
    const { log } = await merge('any-verified')
    const entry = log[0] as { merged_node: Record<string, unknown> }
    expect(entry.merged_node._keep_before).toMatchObject({ status: 'rejected', rejection_reason: 'כפילות' })

    // ביטול: יומן המיזוג חוזר מהמסד, והשורד מקבל את מצבו הקודם.
    const calls: { table: string; payload: unknown; id?: unknown }[] = []
    const undoDb = {
      from(table: string) {
        const st: { op: string; payload?: unknown; id?: unknown } = { op: 'select' }
        const b: Record<string, unknown> = {}
        Object.assign(b, {
          select: () => b, order: () => b, in: () => b, is: () => b,
          eq: (c: string, v: unknown) => { if (c === 'id') st.id = v; return b },
          upsert: () => Promise.resolve({ error: null }),
          update: (p: unknown) => { st.op = 'update'; st.payload = p; calls.push({ table, payload: p, get id() { return st.id } }); return b },
          then: (res: (v: unknown) => void) => Promise.resolve(
            table === 'lineage_merge_log' && st.op === 'select'
              ? { data: [{ id: 'l1', keep_id: 'K', merged_id: 'M', merged_node: entry.merged_node, moved_children: [], moved_beneficiaries: [] }], error: null }
              : { data: null, error: null },
          ).then(res),
        })
        return b
      },
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(await undoMergeBatch(undoDb as any, 'b1')).toBe(1)
    const keep = calls.find(c => c.table === 'lineage_nodes' && c.id === 'K')!
    expect(keep.payload).toMatchObject({ status: 'rejected', rejection_reason: 'כפילות' })
  })
})
