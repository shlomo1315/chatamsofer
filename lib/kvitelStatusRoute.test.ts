import { describe, it, expect, vi, beforeEach } from 'vitest'

// דוח הקליטה מרחוק: נכשל-סגור בלי מפתח, ומחזיר מספרים בלבד.
type Row = Record<string, unknown>
let tables: Record<string, Row[]> = {}
let failTable = ''
function query(table: string) {
  const f: ((r: Row) => boolean)[] = []
  const res = () => {
    if (failTable === table) return { data: null, count: null, error: { message: 'boom' } }
    const data = (tables[table] ?? []).filter(r => f.every(x => x(r)))
    return { data, count: data.length, error: null }
  }
  const q = {
    select: () => q, order: () => q, limit: () => q,
    eq: (k: string, v: unknown) => { f.push(r => r[k] === v); return q },
    neq: (k: string, v: unknown) => { f.push(r => r[k] !== v); return q },
    in: (k: string, v: unknown[]) => { f.push(r => v.includes(r[k])); return q },
    maybeSingle: async () => { const x = res(); return { ...x, data: x.data?.[0] ?? null } },
    upsert: async (r: Row) => { tables[table] = [r]; return { error: null } },
    then: (ok: (v: unknown) => unknown) => Promise.resolve(res()).then(ok),
  }
  return q
}
const db = { from: query }
let list: Row[] = []
const listFn = vi.fn(async () => ({ data: { data: list, has_more: false } }))

vi.mock('resend', () => ({ Resend: class { emails = { receiving: { list: listFn, get: async () => ({ error: 'x' }) } } } }))
vi.mock('@/lib/apiAuth', async () => {
  const { NextResponse } = await import('next/server')
  return {
    getServiceClient: () => db,
    serverMisconfigured: () => NextResponse.json({}, { status: 500 }),
    unauthorized: (error: string) => NextResponse.json({ error }, { status: 401 }),
  }
})

import { GET } from '@/app/api/status/kvitel-mail/route'
import { createStatusKey } from '@/lib/statusKey'
import { __resetRateLimits } from '@/lib/rateLimit'

const call = (key?: string, qs = '') => GET(new Request(`http://t/api/status/kvitel-mail${qs}`, { headers: key ? { 'X-Status-Key': key } : {} }))
const mail = (id: string, extra: Row = {}) => ({ message_id: id, department: 'kvitel', to_email: 'k@chasamsofer.info', from_email: 'secret@example.com', subject: 'נושא סודי', plain_text: `טקסט ${id}`, attachments: [], ...extra })
const item = (id: string, created_at = new Date().toISOString()) => ({ id: `r${id}`, message_id: id, to: ['k@chasamsofer.info'], subject: 'נושא סודי', created_at })

beforeEach(() => {
  tables = {}; failTable = ''; list = []; listFn.mockClear(); __resetRateLimits()
  process.env.RESEND_API_KEY = 'test'
})

describe('GET /api/status/kvitel-mail', () => {
  it('בלי מפתח שמור, בלי כותרת או עם מפתח שגוי: 401 בלי לגשת ל-Resend', async () => {
    expect((await call('x')).status).toBe(401)
    await createStatusKey(db as never)
    expect((await call()).status).toBe(401)
    expect((await call('ks_wrong')).status).toBe(401)
    expect(listFn).not.toHaveBeenCalled()
  })

  it('מפתח חדש מבטל את הקודם, ובמסד נשמר רק hash', async () => {
    const a = (await createStatusKey(db as never))!
    const b = (await createStatusKey(db as never))!
    expect((await call(a)).status).toBe(401)
    expect((await call(b)).status).toBe(200)
    expect(JSON.stringify(tables.app_settings)).not.toContain(b)
  })

  it('סופר נקלט, כפול, חסר ו-eml, ולא חושף תוכן', async () => {
    const key = (await createStatusKey(db as never))!
    list = [item('1'), item('2'), item('3'), item('4'), item('5', '2020-01-01T00:00:00Z')]
    tables.inbound_emails = [
      mail('1', { attachments: [{ filename: 'a.eml' }] }),
      mail('2', { plain_text: 'טקסט 1' }),   // אותו תוכן כמו 1: כפילות
      mail('3'),                             // נשמר ולא נקלט
    ]
    tables.kvitel_requests = [{ id: 'q', channel: 'email', source_ref: '1', status: 'pending', note: null }]
    const res = await call(key)
    const text = await res.text()
    expect(JSON.parse(text)).toMatchObject({
      received: 4, ingested: 1, missing: 3, notStored: 1, storedNoRequest: 2, duplicates: 1,
      requestsByStatus: { pending: 1 }, withEmlAttachment: 1, uncheckedMails: 0,
    })
    expect(text).not.toMatch(/secret|סודי|טקסט/)
  })

  it('כשל במסד מחזיר שגיאה, ולא מיילים חסרים', async () => {
    const key = (await createStatusKey(db as never))!
    list = [item('1')]; failTable = 'inbound_emails'
    expect((await call(key)).status).toBe(502)
  })

  it('since לא תקין: 400', async () => {
    const key = (await createStatusKey(db as never))!
    expect((await call(key, '?since=abc')).status).toBe(400)
  })
})
