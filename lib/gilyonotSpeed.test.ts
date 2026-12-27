import { describe, it, expect, vi, beforeEach } from 'vitest'

// קצב השליחה (הבעלים 18.11: "להשאיר את הקובץ במייל ולהאיץ"): שליחה איטית (PDF כבד) לא מעכבת את הבאות,
// וחריגה מהקצב של Resend (429) נשלחת שוב בלי לספור ניסיון. בלי מיילים אמיתיים: Resend ומסד מדומים.
vi.hoisted(() => { process.env.GILYONOT_RATE_PER_SEC = "10" })

type Row = { id: string; email: string; token: string; attempts: number; status: string; issue_id: string; gilyonot_subscribers: null }
const state = {
  deliveries: [] as Row[],
  rpc: [] as string[],
  sends: [] as { to: string; key?: string }[],
  onSend: null as null | (() => void),
  delayMs: 30,
  limitOnce: new Set<string>(),
}

let providerValue: string | null = null
let failMark = false
function builder(table: string) {
  const f: Record<string, unknown> = {}
  let op = 'select'
  let patch: Record<string, unknown> = {}
  const q: Record<string, unknown> = {
    select: () => q, order: () => q, limit: () => q, lte: () => q, in: () => q,
    eq: (k: string, v: unknown) => { f[k] = v; return q },
    update: (p: Record<string, unknown>) => { op = 'update'; patch = p; return q },
    delete: () => { op = 'delete'; return q },
    maybeSingle: async () => ({ data: table === 'app_settings' && providerValue ? { value: providerValue } : null, error: null }),
    then: (res: (v: unknown) => void) => res(run()),
  }
  function run() {
    if (table === 'gilyonot_deliveries') {
      if (op === 'update') {
        const r = state.deliveries.find(d => d.id === f.id && (f.status === undefined || d.status === f.status))
        if (failMark && patch.status === 'sent') return { data: null, error: { message: '502' } }
        if (r) Object.assign(r, patch)
        return { data: r ? [{ id: r.id }] : [], error: null }
      }
      return { data: state.deliveries.filter(d => d.status === f.status).map(d => ({ ...d })), error: null }
    }
    if (table === 'gilyonot_issues' && op === 'select') {
      return { data: f.status === 'sending' ? [{ id: 'i1', status: 'sending', subject: 'גיליון', parasha: 'ויצא', title: 'גיליון', file_path: 'a.pdf', body_html: '<p>שלום</p>' }] : [], error: null }
    }
    return { data: [], error: null }
  }
  return q
}

const db = {
  from: (t: string) => builder(t),
  rpc: async (name: string) => { state.rpc.push(name); return { data: true, error: null } },
  storage: { from: () => ({ download: async () => ({ data: new Blob(['%PDF']), error: null }) }) },
}

vi.mock('./apiAuth', () => ({ getServiceClient: () => db }))
vi.mock('./jewishCalendar', () => ({ isBlockedForMail: () => false }))
vi.mock('./gilyonotHeichalot', () => ({ heichalotMissingError: () => null, advanceIssueCounter: vi.fn() }))
const ses = vi.hoisted(() => ({ sent: [] as { to: string; attachments?: { filename: string }[] }[], fail: '', uncertain: false }))
vi.mock('./sesMailer', async orig => ({
  ...await orig<typeof import('./sesMailer')>(),
  sendViaSes: async (m: { to: string; attachments?: { filename: string }[] }) => {
    ses.sent.push(m)
    return ses.fail ? { data: null, error: { message: ses.fail, ...(ses.uncertain ? { uncertain: true } : {}) } } : { data: { id: 'ses-' + m.to }, error: null }
  },
}))
vi.mock('resend', () => ({
  Resend: class {
    emails = {
      send: async (p: { to: string }, o?: { idempotencyKey?: string }) => {
        state.sends.push({ to: p.to, key: o?.idempotencyKey })
        state.onSend?.()
        await new Promise(r => setTimeout(r, state.delayMs))
        if (state.limitOnce.delete(p.to)) return { data: null, error: { name: 'rate_limit_exceeded', statusCode: 429, message: 'Too many requests' } }
        return { data: { id: 'r-' + p.to }, error: null }
      },
    }
  },
}))

import { runGilyonotSender, resetGilyonotSenderForTest } from './gilyonotSender'

beforeEach(() => {
  process.env.RESEND_API_KEY = 'test'
  resetGilyonotSenderForTest()
  providerValue = null; failMark = false; ses.sent = []; ses.fail = ''; ses.uncertain = false
  state.rpc = []; state.sends = []; state.onSend = null; state.delayMs = 30; state.limitOnce = new Set()
  state.deliveries = Array.from({ length: 10 }, (_, i) => ({
    id: `d${i}`, email: `u${i}@example.com`, token: `t${i}`, attempts: 0, status: 'pending', issue_id: 'i1', gilyonot_subscribers: null,
  }))
})

describe('קצב שליחת הגיליונות', () => {
  it('שליחה איטית לא מעכבת את הבאות: 10 מיילים של חצי שנייה כל אחד בפחות משתי שניות', async () => {
    state.delayMs = 500
    const t0 = Date.now()
    const res = await runGilyonotSender()
    expect(res).toEqual({ sent: 10, failed: 0 })
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(state.deliveries.every(d => d.status === 'sent')).toBe(true)
  })

  it('חריגה מהקצב של Resend: נשלח שוב באותו מפתח, בלי לספור ניסיון ובלי לעצור את השאר', async () => {
    state.limitOnce.add('u3@example.com')
    const res = await runGilyonotSender()
    expect(res).toEqual({ sent: 10, failed: 0 })
    const tries = state.sends.filter(s => s.to === 'u3@example.com')
    expect(tries.map(s => s.key)).toEqual(['gilyon-d3-0', 'gilyon-d3-0'])
    const d3 = state.deliveries.find(d => d.id === 'd3')!
    expect(d3.status).toBe('sent')
    expect(d3.attempts).toBe(1)
  })

  it('טיק נוסף בזמן שסבב עדיין שולח לא מתחיל סבב שני', async () => {
    state.delayMs = 200
    const first = runGilyonotSender()
    expect(await runGilyonotSender()).toEqual({ sent: 0, failed: 0 })
    expect(await first).toEqual({ sent: 10, failed: 0 })
    expect(state.sends).toHaveLength(10)
  })
})

describe('זיכרון בזמן שליחה', () => {
  it('כמה מיילים בדרך במקביל לפי גודל הקבצים, ולא פחות מ-2', async () => {
    const { inFlightLimit } = await import('./gilyonotSender')
    const MB = 1024 * 1024
    expect(inFlightLimit(1 * MB, 8)).toBe(8)
    expect(inFlightLimit(12 * MB, 8)).toBe(3)
    expect(inFlightLimit(40 * MB, 8)).toBe(2)
  })
})

describe('שליחה דרך אמזון לפי המתג', () => {
  it('ses: כולם יוצאים דרך אמזון עם הקובץ, והמזהה נשמר לדיווחי המסירה', async () => {
    providerValue = 'ses'
    expect(await runGilyonotSender()).toEqual({ sent: 10, failed: 0 })
    expect(state.sends).toHaveLength(0)
    expect(ses.sent.map(m => m.to).sort()).toEqual(state.deliveries.map(d => d.email).sort())
    expect(ses.sent.every(m => m.attachments?.length === 1)).toBe(true)
    expect((state.deliveries[0] as unknown as { resend_id: string }).resend_id).toBe('ses-u0@example.com')
  })
  it('ses-test: שליחה לנמענים נשארת ב-Resend', async () => {
    providerValue = 'ses-test'
    expect(await runGilyonotSender()).toEqual({ sent: 10, failed: 0 })
    expect(ses.sent).toHaveLength(0)
    expect(state.sends).toHaveLength(10)
  })
  it('כישלון באמזון לא עובר בשקט ל-Resend, והנמען נשאר ממתין', async () => {
    providerValue = 'ses'; ses.fail = '554 Message rejected'
    const res = await runGilyonotSender()
    expect(res.sent).toBe(0)
    expect(state.sends).toHaveLength(0)
    expect(state.deliveries.every(d => d.status === 'pending')).toBe(true)
  })
  it('תשובה לא ודאית: הנמען לא חוזר לתור, גם בסבב הבא', async () => {
    providerValue = 'ses'; ses.fail = 'connection closed'; ses.uncertain = true
    await runGilyonotSender()
    const tried = ses.sent.map(m => m.to)
    ses.fail = ''
    await runGilyonotSender()
    expect(ses.sent.filter(m => tried.includes(m.to))).toHaveLength(tried.length)
    expect(state.deliveries.filter(d => tried.includes(d.email)).every(d => d.status === 'failed')).toBe(true)
  })
  it('אמזון קיבלה אבל הסימון במסד נכשל: לא נשלח פעמיים', async () => {
    providerValue = 'ses'; failMark = true
    await runGilyonotSender()
    failMark = false
    await runGilyonotSender()
    const tos = ses.sent.map(m => m.to)
    expect(new Set(tos).size).toBe(tos.length)
  }, 20_000)
})
