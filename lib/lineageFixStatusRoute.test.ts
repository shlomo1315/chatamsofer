import { describe, it, expect, vi, beforeEach } from 'vitest'

// מסד דמה בזיכרון — בלי נתונים חיים ובלי מייל אמיתי.
let allowed = true
const tables: Record<string, Record<string, unknown>[]> = {}
const writes: { table: string; op: string; value: unknown; where: Record<string, unknown> }[] = []
const mails: { to: string; subject: string; html: string }[] = []
const saves: unknown[][] = []

function query(table: string) {
  let rows = [...(tables[table] ?? [])]
  let pending: { op: string; value: unknown } | null = null
  const where: Record<string, unknown> = {}
  const flush = () => { if (pending) { writes.push({ table, ...pending, where: { ...where } }); pending = null } }
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => { where[c] = v; rows = rows.filter(r => r[c] === v); return q },
    or: (expr: string) => {
      const sets = [...expr.matchAll(/(\w+)\.in\.\(([^)]*)\)/g)].map(m => ({ col: m[1], vals: m[2].split(',') }))
      rows = rows.filter(r => sets.some(s => s.vals.includes(String(r[s.col]))))
      return q
    },
    order: (c: string, o: { ascending: boolean }) => {
      rows.sort((a, b) => String(a[c]).localeCompare(String(b[c])) * (o.ascending ? 1 : -1)); return q
    },
    limit: (n: number) => { rows = rows.slice(0, n); return q },
    range: async () => ({ data: rows, error: null }),
    maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => { flush(); return Promise.resolve({ data: rows, error: null }).then(res) },
    update: (value: unknown) => { pending = { op: 'update', value }; return q },
    insert: (value: unknown) => { pending = { op: 'insert', value }; return q },
  }
  return q
}

vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => (allowed ? { userId: 'staff1' } : null),
  forbidden: () => new Response(JSON.stringify({ error: 'אין הרשאה' }), { status: 403 }),
  getServiceClient: () => ({ from: query }),
}))
vi.mock('@/lib/sendMail', () => ({
  deliverMail: async (to: string, subject: string, html: string) => { mails.push({ to, subject, html }); return { ok: true } },
}))
vi.mock('@/lib/activityLog', () => ({ logActivity: async () => {} }))
vi.mock('@/lib/lineageChainSaveDeps', () => ({ lineageSaveDeps: {} }))
vi.mock('@/lib/lineageChainSave', async (orig) => ({
  ...(await orig<typeof import('@/lib/lineageChainSave')>()),
  saveChainFromLink: async (...args: unknown[]) => { saves.push(args); return { ok: true, applied: true, chain: [], status: 'pending' } },
}))

import { GET, POST } from '@/app/api/admin/lineage-fix-status/route'

const get = (qs: string) => GET({ url: `https://x.test/api/admin/lineage-fix-status?${qs}` } as never)
const post = (body: unknown) => POST({ json: async () => body } as never)

const GOOD = ['חתם סופר', 'שמעון', 'יוסף', 'משה', 'אהרן', 'פלוני']
const BAD = ['חתם סופר', 'שמעון', 'יוסף', 'בנימין', 'אהרן', 'פלוני']
const chainOf = (names: string[]) => names.map((name, i) => ({ generation: i + 1, name, relation: 'son' }))
const submit = (names: string[]) => {
  tables.lineage_review_suggestions = [{
    beneficiary_id: 'b1', kind: 'note', created_at: '2026-11-29T08:00:00Z', status: 'pending',
    token: 'tok', root_node_id: 'n1', reviewer_name: 'פלוני',
    payload: { source: 'lineage_link_editor', text: '', chain: chainOf(names) },
  }]
}

beforeEach(() => {
  allowed = true; writes.length = 0; mails.length = 0; saves.length = 0
  tables.beneficiaries = [
    { id: 'b1', id_number: '012345678', spouse_id_number: '222', full_name: 'פלוני', family_name: 'פלוני', email: 'family@example.com', eligibility_status: 'deep_review', deep_review_reason: 'ישן', lineage_node_id: 'n3' },
    { id: 'b2', id_number: 'AB123', spouse_id_number: null, full_name: 'אלמוני', family_name: 'אלמוני', email: null, eligibility_status: 'deep_review', deep_review_reason: null, lineage_node_id: 'n3' },
  ]
  tables.lineage_approved_ref = [
    { key: 'r1', name: 'חתם סופר', generation: 1, parent_key: null },
    { key: 'r2', name: 'שמעון', generation: 2, parent_key: 'r1' },
    { key: 'r3', name: 'יוסף', generation: 3, parent_key: 'r2' },
    { key: 'r4', name: 'משה', generation: 4, parent_key: 'r3' },
    { key: 'r5', name: 'אהרן', generation: 5, parent_key: 'r4' },
  ]
  tables.lineage_nodes = [
    { id: 'n1', name: 'חתם סופר', parent_id: null, generation: 1 },
    { id: 'n2', name: 'שמעון', parent_id: 'n1', generation: 2 },
    { id: 'n3', name: 'יוסף', parent_id: 'n2', generation: 3 },
  ]
  tables.lineage_share_invites = []
  submit(BAD)
})

describe('GET /api/admin/lineage-fix-status', () => {
  it('בלי הרשאה — 403, גם ב-POST', async () => {
    allowed = false
    expect((await get('doc=12345678')).status).toBe(403)
    expect((await post({ id: 'b1', action: 'email' })).status).toBe(403)
    expect(mails).toEqual([])
  })

  it('ת.ז. שלא קיימת — 404; קלט לא תקין — 400', async () => {
    expect((await get('doc=999999999')).status).toBe(404)
    expect((await get(`doc=${encodeURIComponent("1),id.eq.(x")}`)).status).toBe(400)
  })

  it('מוצא לפי ת.ז. בלי אפס מוביל, לפי בן הזוג ולפי דרכון', async () => {
    expect((await (await get('doc=12345678')).json()).beneficiaryId).toBe('b1')
    expect((await (await get('doc=222')).json()).beneficiaryId).toBe('b1')
    expect((await (await get('doc=ab123')).json()).beneficiaryId).toBe('b2')
  })

  it('תיקון שלא תואם: הדור שנכשל, השם המצופה ונוסח מענה — בלי לכתוב ובלי לשלוח', async () => {
    const d = await (await get('doc=012345678')).json()
    expect(d.submission.at).toBe('2026-11-29T08:00:00Z')
    expect(d.linkCheck.ok).toBe(false)
    expect(d.linkCheck.failedGeneration).toBe(4)
    expect(d.linkCheck.rows.find((r: { generation: number }) => r.generation === 4)).toMatchObject({ name: 'בנימין', ok: false, expected: ['משה'] })
    expect(d.plan.kind).toBe('reason')
    expect(d.replyText).toContain('משה')
    expect(writes).toEqual([])
    expect(mails).toEqual([])
  })

  it('תיקון שתואם: התוכנית היא להחיל', async () => {
    submit(GOOD)
    const d = await (await get('id=b1')).json()
    expect(d.linkCheck.ok).toBe(true)
    expect(d.plan).toEqual({ kind: 'apply' })
  })
})

describe('POST /api/admin/lineage-fix-status', () => {
  it('בדוק שוב — תואם: מחיל דרך saveChainFromLink ומעביר לממתין לאישור ראשוני', async () => {
    submit(GOOD)
    const d = await (await post({ id: 'b1', action: 'recheck' })).json()
    expect(d).toMatchObject({ ok: true, changed: true, status: 'pending' })
    expect(saves).toHaveLength(1)
    expect(saves[0][2]).toMatchObject({ token: 'tok', beneficiary_id: 'b1' })
  })

  it('בדוק שוב — לא תואם: נשאר בבדיקה מעמיקה, רק הסיבה מתעדכנת', async () => {
    const d = await (await post({ id: 'b1', action: 'recheck' })).json()
    expect(d).toMatchObject({ ok: true, changed: true, status: 'deep_review' })
    expect(saves).toEqual([])
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ table: 'beneficiaries', op: 'update', where: { id: 'b1', eligibility_status: 'deep_review' } })
    expect((writes[0].value as { deep_review_reason: string }).deep_review_reason).toContain('דור 4')
    expect(writes[0].value).not.toHaveProperty('eligibility_status')
  })

  it('מייל: נשלח רק לתיק הזה, עם הסיבה וקישור תיקון חדש', async () => {
    const d = await (await post({ id: 'b1', action: 'email' })).json()
    expect(d).toMatchObject({ ok: true, sentTo: 'family@example.com' })
    expect(d.html).toBe(mails[0].html)
    expect(d.subject).toBe(mails[0].subject)
    expect(mails).toHaveLength(1)
    expect(mails[0].html).toContain('משה')
    expect(mails[0].html).toMatch(/\/lineage-review\/[\w-]{10,}/)
    expect(writes.map(w => `${w.table}:${w.op}`)).toEqual(['lineage_share_invites:insert', 'beneficiaries:update'])
  })

  it('מייל לתיק בלי כתובת — 400 ולא נשלח כלום', async () => {
    expect((await post({ id: 'b2', action: 'email' })).status).toBe(400)
    expect(mails).toEqual([])
  })

  it('פעולה לא מוכרת — 400', async () => {
    expect((await post({ id: 'b1', action: 'all' })).status).toBe(400)
  })
})
