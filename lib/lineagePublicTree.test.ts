import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─────────────────────────────────────────────────────────────────────────────
// קישור תיקון סדר הדורות: "+" מציג את רשימת הדור מהעץ (כמו ברישום ובניהול),
// הבחירה נכנסת לסדר, והסדר נשלח לשמירה. עץ דמה וקישור דמה — בלי נתונים חיים.
// ─────────────────────────────────────────────────────────────────────────────

const invites: Record<string, Record<string, unknown>> = {}
const save = vi.fn(async (...a: unknown[]) => ({ ok: a.length > 0, applied: true }))

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => {
      let token: unknown
      const q = {
        select: () => q,
        eq: (_c: string, v: unknown) => { token = v; return q },
        maybeSingle: async () => ({ data: invites[String(token)] ?? null }),
      }
      return q
    },
  }),
}))
vi.mock('@/lib/lineageChainSave', () => ({ saveChainFromLink: (...a: unknown[]) => save(...a) }))
vi.mock('@/lib/lineageChainSaveDeps', () => ({ lineageSaveDeps: {} }))
vi.mock('@/lib/earlyLineageGate', () => ({ loadApprovedRefStrict: async () => ({ ok: true, ref: { has: () => true } }) }))
vi.mock('@/lib/maternityInquiry', () => ({ markMaternityInquiryAnswered: async () => {} }))
vi.mock('@/lib/lineageInquiry', () => ({ markLineageInquiryReturned: async () => {} }))

import { POST } from '@/app/api/public/lineage-review/apply/route'
import { __resetRateLimits } from '@/lib/rateLimit'
import { publicGenerationLoader } from '@/lib/lineagePublicTree'
import { rowsFromChain, insertRow, chainFromRows, treeChildrenOf, rel, type TreeNode } from '@/lib/lineageChainEdit'

// עץ דמה: רבינו ← שני בנים ← נכדים. בכל דור גם צומת שאינו מתחת להורה הנכון.
const TREE: TreeNode[] = [
  { id: 'g1', name: 'רבינו החתם סופר', generation: 1, parent_id: null, status: 'verified' },
  { id: 'a', name: 'רבי אברהם שמואל בנימין', generation: 2, parent_id: 'g1', status: 'verified', relation: 'son' },
  { id: 'b', name: 'רבי שמעון', generation: 2, parent_id: 'g1', status: 'verified', relation: 'son' },
  { id: 'a1', name: 'רבי שמחה בונם', generation: 3, parent_id: 'a', status: 'verified', relation: 'son' },
  { id: 'a2', name: 'רבי משה', generation: 3, parent_id: 'a', status: 'verified', relation: 'son_in_law' },
  { id: 'b1', name: 'רבי יוסף', generation: 3, parent_id: 'b', status: 'verified', relation: 'son' },
  { id: 'a1x', name: 'רבי עקיבא', generation: 4, parent_id: 'a1', status: 'verified', relation: 'son' },
]

const okFetch = () => vi.fn(async (u: string) => ({ ok: u.length > 0, json: async () => ({ nodes: TREE }) }))

beforeEach(() => {
  for (const k of Object.keys(invites)) delete invites[k]
  __resetRateLimits(); save.mockClear()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'
})

describe('רשימת הבחירה בקישור התיקון', () => {
  it('טוען מהנתיב הציבורי של בורר הרישום (מאושרים בלבד), פעם אחת לכל העורך', async () => {
    const f = okFetch()
    const load = publicGenerationLoader(f)
    await load(3); await load(4); await load(2)
    expect(f).toHaveBeenCalledTimes(1)
    expect(f).toHaveBeenCalledWith('/api/lineage?all=1')
  })

  it('מחזיר את הדור המבוקש ואת הדור שמעליו — כמו נתיב הניהול', async () => {
    const nodes = await publicGenerationLoader(okFetch())(3)
    expect(nodes.map(n => n.id).sort()).toEqual(['a', 'a1', 'a2', 'b', 'b1'])
  })

  it('כל ילדי הדור הקודם מוצגים לבחירה, ורק הם', async () => {
    const nodes = await publicGenerationLoader(okFetch())(3)
    expect(treeChildrenOf(nodes, 'רבי אברהם שמואל בנימין', 3).map(n => n.name)).toEqual(['רבי משה', 'רבי שמחה בונם'])
  })

  it('דור 2 — כל בני רבינו', async () => {
    const nodes = await publicGenerationLoader(okFetch())(2)
    expect(treeChildrenOf(nodes, 'רבינו החתם סופר', 2)).toHaveLength(2)
  })

  it('כשל טעינה לא נתקע: הלחיצה הבאה טוענת שוב', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce({ ok: false, json: async () => ({}) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ nodes: TREE }) })
    const load = publicGenerationLoader(f)
    await expect(load(3)).rejects.toThrow()
    expect((await load(3)).length).toBeGreaterThan(0)
    expect(f).toHaveBeenCalledTimes(2)
  })
})

describe('הזרימה המלאה: בחירה מהרשימה ושמירה', () => {
  it('דור חסר שנבחר מהרשימה נכנס במקומו ונשמר דרך הקישור', async () => {
    // הסדר הרשום חסר את דור 3 (רבי שמחה בונם) — מדור 2 קופץ ישר לדור 4.
    const saved = [
      { generation: 1, name: 'רבינו החתם סופר', relation: null },
      { generation: 2, name: 'רבי אברהם שמואל בנימין', relation: 'son' },
      { generation: 3, name: 'רבי עקיבא', relation: 'son' },
      ...Array.from({ length: 5 }, (_, i) => ({ generation: 4 + i, name: `רבי פלוני ${i + 4}`, relation: 'son' })),
    ]
    let rows = rowsFromChain(saved)
    // "+" אחרי דור 2 — העורך מבקש את דור 3 ומציג את ילדי הדור הקודם.
    const at = 2
    const list = treeChildrenOf(await publicGenerationLoader(okFetch())(at + 1), rows[at - 1].name, at + 1)
    const picked = list.find(n => n.name === 'רבי שמחה בונם')!
    rows = insertRow(rows, at, { name: picked.name, relation: rel(picked.relation) ?? 'son' })
    const chain = chainFromRows(rows)
    expect(chain[2]).toEqual({ generation: 3, name: 'רבי שמחה בונם', relation: 'son' })
    expect(chain[3].name).toBe('רבי עקיבא')

    const token = 'tok-pick-000000000001'
    invites[token] = {
      token, root_node_id: 'g1', recipient_name: 'משפחת בדיקה', beneficiary_id: 'b-pick', mode: 'order',
      revoked_at: null, expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    }
    const res = await POST({ json: async () => ({ token, chain }), headers: new Headers() } as never)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, applied: true })
    expect(save).toHaveBeenCalledTimes(1)
    const sentChain = save.mock.calls[0][3] as { name: string }[]
    expect(sentChain.map(c => c.name).slice(0, 4)).toEqual(['רבינו החתם סופר', 'רבי אברהם שמואל בנימין', 'רבי שמחה בונם', 'רבי עקיבא'])
  })
})
