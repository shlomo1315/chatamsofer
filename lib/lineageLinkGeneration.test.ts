import { describe, it, expect, vi, beforeEach } from 'vitest'
import { linkGenerationNodes } from '@/lib/lineageLinkGeneration'
import { treeChildrenOf, type TreeNode } from '@/lib/lineageChainEdit'

// עץ דמה בזיכרון — בלי נתונים חיים.
const n = (id: string, name: string, generation: number, parent_id: string | null, status = 'verified'): TreeNode =>
  ({ id, name, generation, parent_id, status, relation: 'son' })

describe('רשימת "דור קיים מאותו גזע" בקישור הציבורי', () => {
  it('דור 3: מוצגים ילדי ההורה המאושרים שתואמים לקובץ המאושר תחת אותו הורה', () => {
    const rows = [
      n('p1', 'רבי אברהם', 2, 'root'), n('p2', 'רבי שמעון', 2, 'root'),
      n('c1', 'רבי יצחק', 3, 'p1'), n('c2', 'רבי יעקב', 3, 'p1'),
      n('c3', 'רבי לוי', 3, 'p2'),
      n('c4', 'נכד שהוצג כבן', 3, 'p1'),
    ]
    const inRef = (name: string, _g: number, parent: string | null) => parent === 'רבי אברהם' && name !== 'נכד שהוצג כבן'
    const nodes = linkGenerationNodes(rows, 3, inRef)
    expect(treeChildrenOf(nodes, 'רבי אברהם', 3).map(x => x.name)).toEqual(['רבי יעקב', 'רבי יצחק'])
  })

  it('צמתים שממתינים לאישור לא נחשפים בקישור הציבורי', () => {
    const rows = [n('p', 'רבי אברהם', 6, null), n('a', 'רבי משה', 7, 'p'), n('b', 'שם ממתין', 7, 'p', 'pending')]
    const nodes = linkGenerationNodes(rows, 7, () => false)
    expect(nodes.map(x => x.id).sort()).toEqual(['a', 'p'])
    expect(treeChildrenOf(nodes, 'רבי אברהם', 7).map(x => x.name)).toEqual(['רבי משה'])
  })
})

// ── הנתיב: קישור תקף בלבד ──
const invites: Record<string, Record<string, unknown>> = {}
const ROWS = [n('p', 'רבי אברהם', 6, null), n('a', 'רבי משה', 7, 'p')]
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (table: string) => {
      let token: unknown
      const q = {
        select: () => q, order: () => q, in: () => q,
        eq: (c: string, v: unknown) => { if (c === 'token') token = v; return q },
        maybeSingle: async () => ({ data: invites[String(token)] ?? null }),
        then: (r: (v: unknown) => unknown) => r({ data: table === 'lineage_nodes' ? ROWS : [], error: null }),
      }
      return q
    },
  }),
}))
vi.mock('@/lib/lineageApprovedRef', () => ({ getApprovedRefTree: async () => () => true }))

import { GET } from '@/app/api/public/lineage-review/generation/route'
import { __resetRateLimits } from '@/lib/rateLimit'

const req = (qs: string) => ({ nextUrl: new URL(`http://x/api?${qs}`), headers: new Headers({ 'x-forwarded-for': '5.100.248.1' }) }) as never
const invite = (token: string, days: number, mode = 'order') => {
  invites[token] = { revoked_at: null, mode, expires_at: new Date(Date.now() + days * 86_400_000).toISOString() }
}

describe('GET /api/public/lineage-review/generation', () => {
  beforeEach(() => {
    for (const k of Object.keys(invites)) delete invites[k]
    __resetRateLimits()
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'
  })

  it('קישור תיקון תקף — מחזיר את צמתי הדור', async () => {
    invite('tok-ok', 10)
    const res = await GET(req('token=tok-ok&gen=7'))
    expect(res.status).toBe(200)
    expect((await res.json()).nodes.map((x: TreeNode) => x.name)).toContain('רבי משה')
  })

  it('קישור שפג, קישור שאינו לתיקון סדר, או בלי טוקן — נחסם', async () => {
    invite('tok-old', -1); invite('tok-full', 10, 'full')
    expect((await GET(req('token=tok-old&gen=7'))).status).toBe(403)
    expect((await GET(req('token=tok-full&gen=7'))).status).toBe(403)
    expect((await GET(req('gen=7'))).status).toBe(400)
  })
})
