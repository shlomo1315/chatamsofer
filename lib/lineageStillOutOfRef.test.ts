import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { stillOutOfRef } from './lineageChainSave'
import { OUT_OF_REF_NODE_REASON } from './outOfRefReason'

type N = { id: string; parent_id: string | null; name: string; generation: number; status: string; rejection_reason?: string | null }

function fakeDb(nodes: N[]): SupabaseClient {
  const byId = new Map(nodes.map(n => [n.id, n]))
  return {
    from: () => ({
      select: () => ({
        eq: (_c: string, id: string) => ({
          maybeSingle: async () => ({ data: byId.get(id) ? { rejection_reason: null, ...byId.get(id) } : null }),
        }),
      }),
    }),
  } as unknown as SupabaseClient
}

// שרשרת: 1 החתם סופר → 2 → 3 → 4 → 5 → 6 → 7 (המשפחה)
const chain = (over: Partial<Record<number, Partial<N>>> = {}): N[] =>
  [1, 2, 3, 4, 5, 6, 7].map(g => ({
    id: `n${g}`, parent_id: g === 1 ? null : `n${g - 1}`, name: `דור ${g}`, generation: g, status: 'verified', ...over[g],
  }))

describe('stillOutOfRef — המשפחה עדיין עוברת בדור 2–5 שאינו בקובץ', () => {
  it('דור 5 נדחה כמחוץ לקובץ (והילדים ירשו את הדחייה) → מחזיר את דור 5', async () => {
    const db = fakeDb(chain({
      5: { status: 'rejected', rejection_reason: OUT_OF_REF_NODE_REASON },
      6: { status: 'rejected', rejection_reason: OUT_OF_REF_NODE_REASON },
      7: { status: 'rejected', rejection_reason: OUT_OF_REF_NODE_REASON },
    }))
    expect(await stillOutOfRef(db, 'n7')).toEqual({ generation: 5, name: 'דור 5' })
  })

  it('המשפחה עברה לענף מאושר → null', async () => {
    expect(await stillOutOfRef(fakeDb(chain()), 'n7')).toBeNull()
  })

  it('דחייה ידנית של המשרד בדור 3 → null (נשאר נעול)', async () => {
    const db = fakeDb(chain({ 3: { status: 'rejected', rejection_reason: 'לא צאצא' } }))
    expect(await stillOutOfRef(db, 'n7')).toBeNull()
  })

  it('דור 6 שנדחה (מחוץ לדורות 2–5) → null', async () => {
    const db = fakeDb(chain({ 6: { status: 'rejected', rejection_reason: OUT_OF_REF_NODE_REASON } }))
    expect(await stillOutOfRef(db, 'n7')).toBeNull()
  })

  it('בלי צומת → null', async () => {
    expect(await stillOutOfRef(fakeDb(chain()), null)).toBeNull()
  })
})
