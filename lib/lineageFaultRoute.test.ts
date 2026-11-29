import { describe, it, expect, vi, beforeEach } from 'vitest'

// מסד דמה בזיכרון — בלי נתונים חיים.
let allowed = true
const tables: Record<string, Record<string, unknown>[]> = {}
const writes: string[] = []

function query(table: string) {
  let rows = [...(tables[table] ?? [])]
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => { rows = rows.filter(r => r[c] === v); return q },
    order: (c: string, o: { ascending: boolean }) => {
      rows.sort((a, b) => String(a[c]).localeCompare(String(b[c])) * (o.ascending ? 1 : -1)); return q
    },
    limit: (n: number) => { rows = rows.slice(0, n); return q },
    range: async () => ({ data: rows, error: null }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(res),
    update: () => { writes.push(table); return q },
    insert: () => { writes.push(table); return q },
  }
  return q
}

vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => allowed,
  forbidden: () => new Response(JSON.stringify({ error: 'אין הרשאה' }), { status: 403 }),
  getServiceClient: () => ({ from: query }),
}))

import { GET } from '@/app/api/admin/beneficiaries/[id]/lineage-fault/route'

const call = (id: string) => GET({} as never, { params: Promise.resolve({ id }) })

beforeEach(() => {
  allowed = true; writes.length = 0
  tables.beneficiaries = [{ id: 'b1', id_number: '1', full_name: 'פלוני', family_name: 'פלוני', eligibility_status: 'deep_review', deep_review_reason: 'דור 2–5 אינו בקובץ המאושר', lineage_node_id: 'x5' }]
  tables.lineage_approved_ref = [
    { key: 'r1', name: 'חתם סופר', generation: 1, parent_key: null },
    { key: 'r2', name: 'שמעון', generation: 2, parent_key: 'r1' },
    { key: 'r3', name: 'יוסף', generation: 3, parent_key: 'r2' },
    { key: 'r4', name: 'משה', generation: 4, parent_key: 'r3' },
  ]
  tables.lineage_nodes = [
    { id: 'n1', name: 'חתם סופר', parent_id: null, generation: 1 },
    { id: 'n2', name: 'שמעון', parent_id: 'n1', generation: 2 },
    { id: 'n3', name: 'יוסף', parent_id: 'n2', generation: 3 },
    { id: 'x4', name: 'בנימין', parent_id: 'n3', generation: 4 },
    { id: 'x5', name: 'אברהם', parent_id: 'x4', generation: 5 },
  ]
  tables.lineage_review_suggestions = [
    { beneficiary_id: 'b1', kind: 'note', created_at: '2026-11-27', status: 'pending', payload: { source: 'lineage_link_editor', text: 'מילאנו הכול', chain: [] } },
    { beneficiary_id: 'b1', kind: 'note', created_at: '2026-11-28', status: 'pending', payload: { source: 'staff', text: 'הערת צוות' } },
  ]
  tables.lineage_share_invites = [{ beneficiary_id: 'b1', mode: 'order', created_at: '2026-11-24', last_used_at: null, expires_at: '2099-01-01', revoked_at: null }]
})

describe('GET /api/admin/beneficiaries/[id]/lineage-fault', () => {
  it('בלי הרשאת עריכה בעץ — 403', async () => {
    allowed = false
    expect((await call('b1')).status).toBe(403)
  })

  it('מחזיר את הדור הכושל, מה מצופה, ורק תשובות מהקישור — בלי לכתוב למסד', async () => {
    const res = await call('b1')
    expect(res.status).toBe(200)
    const d = await res.json()
    expect(d.failedGeneration).toBe(4)
    expect(d.rows.find((r: { generation: number }) => r.generation === 4)).toMatchObject({ name: 'בנימין', ok: false, expected: ['משה'] })
    expect(d.answers.map((a: { text: string }) => a.text)).toEqual(['מילאנו הכול'])
    expect(d.link).toEqual({ sent: true, opened: false, expired: false })
    expect(writes).toEqual([])
  })

  it('תיק שלא קיים — 404', async () => {
    expect((await call('nope')).status).toBe(404)
  })
})
