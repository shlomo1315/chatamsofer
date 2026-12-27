import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { dafPlain, freeRangesText, shortName, timeAgo, tractateState } from './admin'
import { cancelCommitment, registerLearner, takeRange, updateLearner } from './data'
import { eventText } from './eventText'
import { issueShasSession, maskPhone, verifyShasSession } from './nedarimSession'

// שדרוג חלוקת הש"ס (20.12): יומן האירועים, סשן נדרים, עזרי הלוח, והחסימה של שיוך ממסך הניהול.

// ── db מדומה: כל שרשרת מחזירה את עצמה; await מחזיר את התוצאה שהוגדרה לטבלה ולפעולה ──
type Call = { table: string; op: string; payload?: unknown }
function fakeDb(results: Record<string, unknown>) {
  const calls: Call[] = []
  const db = {
    from(table: string) {
      let op = 'select'
      const chain: Record<string, unknown> = {}
      const self = new Proxy(chain, {
        get(_t, prop: string) {
          if (prop === 'then') {
            const r = results[`${table}.${op}`] ?? { data: null, error: null }
            return (res: (v: unknown) => void) => res(r)
          }
          return (...args: unknown[]) => {
            if (['insert', 'update', 'delete', 'upsert'].includes(prop)) { op = prop; calls.push({ table, op, payload: args[0] }) }
            if (prop === 'maybeSingle' || prop === 'single') {
              return Promise.resolve(results[`${table}.${op}.${prop}`] ?? results[`${table}.${op}`] ?? { data: null, error: null })
            }
            return self
          }
        },
      })
      return self
    },
  }
  return { db: db as never, calls }
}

describe('יומן — נכתב משכבת הנתונים', () => {
  it('רישום חדש → registered (עם סימון ניסיון)', async () => {
    const learner = { id: 'L1', id_number: '000000018', is_test: true }
    const { db, calls } = fakeDb({
      'shas_learners.select.maybeSingle': { data: null },
      'shas_learners.insert.single': { data: learner, error: null },
    })
    const r = await registerLearner(db, { idNumber: '000000018', fullName: 'משה כהן', source: 'phone', isTest: true })
    expect(r.ok && !r.existing).toBe(true)
    const ev = calls.find((c) => c.table === 'shas_events')
    expect(ev?.payload).toMatchObject({ learner_id: 'L1', kind: 'registered', source: 'phone', actor: 'טלפון', details: { isTest: true } })
  })

  it('קבלת דפים → took; דפים תפוסים → taken_conflict', async () => {
    const cycle = { id: 'c1', hebrew_year: 5788, label: '', yahrzeit_date: '', current_round: 1 }
    const ok = fakeDb({
      'shas_commitments.select.maybeSingle': { data: null },
      'shas_commitments.select': { data: [] },
      'shas_commitments.insert.single': { data: { id: 'k1', tractate: 'shabbat', from_daf: 10, to_daf: 20 }, error: null },
    })
    const r = await takeRange(ok.db, { learner: { id: 'L1' }, cycle, tractate: 'shabbat', from: 10, to: 20, source: 'nedarim' })
    expect(r.ok).toBe(true)
    expect(ok.calls.find((c) => c.table === 'shas_events')?.payload).toMatchObject({
      commitment_id: 'k1', kind: 'took', source: 'nedarim', details: { tractate: 'shabbat', from: 10, to: 20 },
    })
    const busy = fakeDb({
      'shas_commitments.select.maybeSingle': { data: null },
      'shas_commitments.select': { data: [{ from_daf: 15, to_daf: 30 }] },
    })
    const r2 = await takeRange(busy.db, { learner: { id: 'L1' }, cycle, tractate: 'shabbat', from: 10, to: 20, source: 'phone' })
    expect(r2.ok).toBe(false)
    expect(busy.calls.find((c) => c.table === 'shas_events')?.payload).toMatchObject({ kind: 'taken_conflict', details: { from: 10, to: 20 } })
  })

  it('ביטול → cancelled עם מי ביטל, הערוץ והסיבה', async () => {
    const { db, calls } = fakeDb({
      'shas_commitments.update': { data: [{ id: 'k1', learner_id: 'L1', tractate: 'shabbat', from_daf: 10, to_daf: 20 }], error: null },
    })
    expect(await cancelCommitment(db, { id: 'k1', by: 'sara@x.org', source: 'admin', reason: 'רישום כפול', note: 'ביקש' })).toBe(true)
    expect(calls.find((c) => c.table === 'shas_events')?.payload).toMatchObject({
      kind: 'cancelled', source: 'admin', actor: 'sara@x.org', details: { reason: 'רישום כפול', note: 'ביקש', from: 10 },
    })
  })

  it('ביטול שלא נמצא — לא נרשם כלום', async () => {
    const { db, calls } = fakeDb({ 'shas_commitments.update': { data: [], error: null } })
    expect(await cancelCommitment(db, { id: 'k1', by: 'טלפון', source: 'phone', learnerId: 'L1' })).toBe(false)
    expect(calls.some((c) => c.table === 'shas_events')).toBe(false)
  })

  it('עדכון פרטים → details_changed רק עם מה שבאמת השתנה (לפני ← אחרי)', async () => {
    const { db, calls } = fakeDb({
      'shas_learners.select.maybeSingle': { data: { full_name: 'יעקב פרימן', phone: '0501234567', city: 'בני ברק', notes: null } },
      'shas_learners.update': { error: null },
    })
    expect(await updateLearner(db, 'L1', { fullName: 'יעקב פרידמן', phone: '050-1234567', city: 'בני ברק' }, { source: 'admin', actor: 'sara@x.org' })).toBe(true)
    const ev = calls.find((c) => c.table === 'shas_events')
    expect(ev?.payload).toMatchObject({
      kind: 'details_changed', actor: 'sara@x.org',
      details: { changes: [{ field: 'full_name', before: 'יעקב פרימן', after: 'יעקב פרידמן' }] },
    })
  })
})

describe('סשן נדרים', () => {
  beforeEach(() => { process.env.SHAS_NEDARIM_SESSION_SECRET = 'unit-secret' })

  it('טוקן תקף מזוהה; פג אחרי 30 דקות; מזויף נדחה', () => {
    const t0 = Date.UTC(2026, 11, 20, 10)
    const s = issueShasSession('L1', '000000018', t0)!
    expect(verifyShasSession(s.token, t0 + 60_000)).toEqual({ ok: true, learnerId: 'L1', idNumber: '000000018' })
    expect(verifyShasSession(s.token, t0 + 31 * 60_000)).toEqual({ ok: false, reason: 'expired' })
    const [body, sig] = s.token.split('.')
    const otherBody = Buffer.from(JSON.stringify({ l: 'L2', i: '000000026', e: t0 + 999_999 })).toString('base64url')
    expect(verifyShasSession(`${otherBody}.${sig}`, t0).ok).toBe(false)
    expect(verifyShasSession(`${body}.x${sig.slice(1)}`, t0).ok).toBe(false)
    expect(verifyShasSession('', t0)).toEqual({ ok: false, reason: 'missing' })
  })

  it('בלי סוד בשרת — לא מנפיקים ולא מקבלים', () => {
    const s = issueShasSession('L1', '000000018')!
    delete process.env.SHAS_NEDARIM_SESSION_SECRET
    const prev = process.env.SUPABASE_SERVICE_ROLE_KEY
    delete process.env.SUPABASE_SERVICE_ROLE_KEY
    expect(issueShasSession('L1', '000000018')).toBeNull()
    expect(verifyShasSession(s.token).ok).toBe(false)
    if (prev) process.env.SUPABASE_SERVICE_ROLE_KEY = prev
  })

  it('רמז לטלפון', () => {
    expect(maskPhone('0501234567')).toBe('05X-XXX-4567')
    expect(maskPhone('026512345')).toBe('02X-XXX-2345')
    expect(maskPhone(null)).toBeNull()
  })
})

describe('עזרי הלוח ("מסכת ודפיה")', () => {
  it('מצב מסכת', () => {
    expect(tractateState({ taken: 0, total: 63 })).toBe('empty')
    expect(tractateState({ taken: 10, total: 63 })).toBe('partial')
    expect(tractateState({ taken: 63, total: 63 })).toBe('done')
  })
  it('אות הדף בלי גרשיים, וטווחים פנויים במילים', () => {
    expect(dafPlain(2)).toBe('ב')
    expect(dafPlain(15)).toBe('טו')
    expect(dafPlain(157)).toBe('קנז')
    expect(freeRangesText([{ from: 2, to: 25 }, { from: 30, to: 30 }])).toBe('ב׳–כ״ה · ל׳')
    expect(freeRangesText([{ from: 2, to: 3 }, { from: 5, to: 6 }, { from: 8, to: 9 }], 2)).toBe('ב׳–ג׳ · ה׳–ו׳ · ועוד 1')
  })
  it('שם קצר וזמן יחסי', () => {
    expect(shortName('משה כהן')).toBe('מ׳ כהן')
    expect(shortName('אליעזר בן ציון שפירא')).toBe('א׳ בן ציון שפירא')
    expect(shortName(null)).toBe('ללא שם')
    const now = Date.UTC(2026, 11, 20, 12)
    expect(timeAgo(new Date(now - 30_000).toISOString(), now)).toBe('עכשיו')
    expect(timeAgo(new Date(now - 5 * 60_000).toISOString(), now)).toBe('לפני 5 דק׳')
    expect(timeAgo(new Date(now - 2 * 3_600_000).toISOString(), now)).toBe('לפני שעתיים')
    expect(timeAgo(new Date(now - 26 * 3_600_000).toISOString(), now)).toBe('אתמול')
  })
})

describe('ניסוח היומן', () => {
  it('כל סוג במילים', () => {
    expect(eventText({ kind: 'took', source: 'phone', actor: 'טלפון', details: { tractate: 'shabbat', from: 10, to: 20 } }))
      .toEqual({ title: 'קיבל על עצמו שבת י׳–כ׳', sub: '11 דפים' })
    expect(eventText({ kind: 'cancelled', source: 'admin', actor: 'sara@x.org', details: { tractate: 'berachot', from: 2, to: 64, reason: 'רישום כפול' } }))
      .toEqual({ title: 'בוטל: ברכות (כל המסכת)', sub: 'על ידי sara@x.org · סיבה: רישום כפול' })
    expect(eventText({ kind: 'details_changed', source: 'admin', actor: 'a@b', details: { changes: [{ field: 'full_name', before: 'א', after: 'ב' }] } }).title)
      .toBe('שינוי פרטים — השם: "א" ← "ב"')
    expect(eventText({ kind: 'login', source: 'nedarim', actor: null, details: { ok: false } }).title).toBe('ניסיון כניסה כושל לטופס נדרים')
    expect(eventText({ kind: 'registered', source: 'nedarim', actor: null, details: {} }).title).toBe('מילא פרטים בנדרים')
  })
})

// ── 🔴 החסימה בשרת: אין שיוך ואין רישום ממסך הניהול ──
const staff = { userId: 'u1', email: 'sara@x.org' }
vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => staff,
  forbidden: () => new Response(null, { status: 403 }),
  getServiceClient: () => ({}),
  serverMisconfigured: () => new Response(null, { status: 500 }),
}))
vi.mock('@/lib/activityLog', () => ({ logActivity: async () => undefined }))

describe('🔴 מסך הניהול לא רושם ולא משייך', () => {
  it('POST שיוך דפים → 403, גם בפנייה ישירה', async () => {
    const { POST } = await import('@/app/api/admin/shas/commitments/route')
    const res = await POST()
    expect(res.status).toBe(403)
    expect((await res.json()).error).toContain('בטלפון או בנדרים')
  })
  it('POST הוספת לומד → 403', async () => {
    const { POST } = await import('@/app/api/admin/shas/learners/route')
    expect((await POST()).status).toBe(403)
  })
  it('ביטול בלי סיבה → 400', async () => {
    const { DELETE } = await import('@/app/api/admin/shas/commitments/route')
    const res = await DELETE(new NextRequest('https://x.test/api/admin/shas/commitments?id=11111111-2222-3333-4444-555555555555'))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toContain('סיבה')
  })
})
