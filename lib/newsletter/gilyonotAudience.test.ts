import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─────────────────────────────────────────────────────────────────────────────
// ניוזלטר למקבלי הגיליון השבועי + קבצים מצורפים.
// הודעה מיוחדת לרשימות הגיליון, בלי לגעת במונה הגיליונות ובלי ההיכלות.
// ─────────────────────────────────────────────────────────────────────────────

const lists = vi.hoisted(() => ({
  loadLists: vi.fn(),
  resolveRecipients: vi.fn(),
}))
vi.mock('../gilyonotLists', () => lists)
vi.mock('../unsubscribe', () => ({ suppressionSet: async () => new Set(['gone@x.com']), unsubscribeUrl: () => 'u' }))

import { resolveSegment } from './segments'
import { sendOneByOne, newPace, learnPace, stopCampaignSender, resetCampaignSenderForTest } from './sender'
import { parseAttachments, safeFileName, fitsInMail } from './attachments'

/** db מינימלי: מתעד עדכונים ל-campaign_recipients ומחזיר סטטוס קמפיין */
function fakeDb(status = 'sending') {
  const updates: { id: string; patch: Record<string, unknown> }[] = []
  const db = {
    from(table: string) {
      let patch: Record<string, unknown> = {}
      const q = {
        select: () => q,
        update: (p: Record<string, unknown>) => { patch = p; return q },
        in: () => q,
        eq: (col: string, val: string) => {
          if (table === 'campaign_recipients' && col === 'id') updates.push({ id: val, patch })
          return q
        },
        maybeSingle: async () => ({ data: { status } }),
        then: (ok: (v: unknown) => void) => Promise.resolve({ error: null }).then(ok),
      }
      return q
    },
    rpc: () => Promise.resolve({ error: null }),
  }
  return { db, updates }
}

const rec = (i: number) => ({ id: `r${i}`, email: `a${i}@x.com`, merge_data: {}, attempts: 0 })
const links = [{ filename: 'מעיין.pdf', path: 'https://signed/x' }]

describe('מקור "מקבלי הגיליון השבועי"', () => {
  beforeEach(() => { lists.loadLists.mockReset(); lists.resolveRecipients.mockReset() })

  it('בלי בחירה — הרשימות שמסומנות כברירת מחדל ופעילות בלבד', async () => {
    lists.loadLists.mockResolvedValue([
      { id: 'main', active: true, preselected: true },
      { id: 'dist', active: true, preselected: false },
      { id: 'old', active: false, preselected: true },
    ])
    lists.resolveRecipients.mockResolvedValue({ recipients: [{ email: 'a@x.com', subscriberId: 's1' }] })
    const { recipients } = await resolveSegment({} as never, { source: 'gilyonot' })
    expect(lists.resolveRecipients).toHaveBeenCalledWith(expect.anything(), ['main'])
    expect(recipients.map(r => r.email)).toEqual(['a@x.com'])
  })

  it('בחירה מפורשת של רשימות עוברת כמו שהיא', async () => {
    lists.resolveRecipients.mockResolvedValue({ recipients: [] })
    await resolveSegment({} as never, { source: 'gilyonot', gilyonotListIds: ['dist', 'main'] })
    expect(lists.loadLists).not.toHaveBeenCalled()
    expect(lists.resolveRecipients).toHaveBeenCalledWith(expect.anything(), ['dist', 'main'])
  })

  it('הסרה ידנית, תוספת ידנית ומי שביטל בניוזלטר — כמו בשאר המקורות', async () => {
    lists.resolveRecipients.mockResolvedValue({ recipients: [
      { email: 'a@x.com', subscriberId: null }, { email: 'b@x.com', subscriberId: null }, { email: 'gone@x.com', subscriberId: null },
    ] })
    const { recipients, stats } = await resolveSegment({} as never, {
      source: 'gilyonot', gilyonotListIds: ['main'], excluded: ['b@x.com'], manual: [{ email: 'c@x.com' }],
    })
    expect(recipients.map(r => r.email).sort()).toEqual(['a@x.com', 'c@x.com'])
    expect(stats.excluded).toBe(1)
    expect(stats.suppressed).toBe(1)
  })
})

describe('שליחה מייל-מייל עם קבצים מצורפים', () => {
  const fast = () => ({ perSec: 1000, learned: true })
  const ok = { data: { id: 'ok' }, error: null, headers: null }
  const run = (db: unknown, send: unknown, n: number, pace = fast()) => sendOneByOne(db as never, { emails: { send } } as never, 'c1',
    Array.from({ length: n }, (_, i) => rec(i + 1)), Array.from({ length: n }, (_, i) => ({ to: `a${i + 1}@x.com` })) as never, links, pace, 1)
  beforeEach(() => resetCampaignSenderForTest())

  it('כל מייל יוצא עם הקבצים, עם מפתח קבוע, ומסומן נשלח', async () => {
    const { db, updates } = fakeDb()
    const send = vi.fn().mockResolvedValue(ok)
    expect(await run(db, send, 2)).toEqual({ sent: 2, failed: 0, stopped: false })
    expect(send.mock.calls[0][0].attachments).toEqual(links)
    expect(send.mock.calls.map(c => c[1].idempotencyKey)).toEqual(['nl-r1-0', 'nl-r2-0'])
    expect(updates.filter(u => u.patch.status === 'sent').map(u => u.id).sort()).toEqual(['r1', 'r2'])
  })

  it('🔴 מייל איטי לא מעכב את הבאים אחריו', async () => {
    const { db } = fakeDb()
    let now = 0, peak = 0
    const send = vi.fn(async () => { peak = Math.max(peak, ++now); await new Promise(r => setTimeout(r, 60)); now--; return ok })
    expect((await run(db, send, 10)).sent).toBe(10)
    expect(peak).toBeGreaterThan(2)
  })

  it('חסימת קצב: מנסים שוב באותו מפתח, בלי לספור ניסיון', async () => {
    const { db, updates } = fakeDb()
    const send = vi.fn().mockResolvedValueOnce({ data: null, error: { name: 'rate_limit_exceeded', message: 'slow' } }).mockResolvedValue(ok)
    expect(await run(db, send, 1)).toEqual({ sent: 1, failed: 0, stopped: false })
    expect(send.mock.calls[0][1]).toEqual(send.mock.calls[1][1])
    expect(updates).toHaveLength(1)
  })

  it('חסימת קצב שנמשכת עוצרת את הסבב, והנמען נשאר pending', async () => {
    const { db, updates } = fakeDb()
    const send = vi.fn().mockResolvedValue({ data: null, error: { name: 'rate_limit_exceeded', message: 'slow' } })
    expect(await run(db, send, 1)).toEqual({ sent: 0, failed: 0, stopped: true })
    expect(updates).toEqual([])
  })

  it('כתובת בעייתית אחת נספרת כניסיון ולא עוצרת את השאר', async () => {
    const { db, updates } = fakeDb()
    const send = vi.fn().mockResolvedValueOnce({ data: null, error: { name: 'validation_error', message: 'bad' } }).mockResolvedValue(ok)
    expect(await run(db, send, 3)).toEqual({ sent: 2, failed: 1, stopped: false })
    expect(updates.find(u => u.id === 'r1')?.patch).toMatchObject({ attempts: 1, status: 'pending' })
  })

  it('Resend לא זמין: עוצרים אחרי כמה כשלים ברצף ולא שורפים את כל הרשימה', async () => {
    const { db } = fakeDb()
    const send = vi.fn().mockResolvedValue({ data: null, error: { name: 'application_error', message: 'down' } })
    const res = await run(db, send, 50, { perSec: 200, learned: true })
    expect(res.stopped).toBe(true)
    expect(res.failed).toBeLessThan(20)
  })

  it('מפתח שכבר שימש = המייל כבר יצא: מסומן נשלח ולא נשלח שוב', async () => {
    const { db, updates } = fakeDb()
    const send = vi.fn().mockResolvedValue({ data: null, error: { name: 'invalid_idempotent_request', message: 'used' } })
    expect((await run(db, send, 1)).sent).toBe(1)
    expect(updates[0].patch.status).toBe('sent')
  })

  it('כיבוי השרת בפריסה: לא לוקחים נמענים חדשים', async () => {
    const { db } = fakeDb()
    const send = vi.fn(async () => { void stopCampaignSender(); return ok })
    const res = await run(db, send, 10)
    expect(res.stopped).toBe(true)
    expect(res.sent).toBe(send.mock.calls.length)
    expect(res.sent).toBeLessThan(10)
  })

  it('הקצב נלמד מ-Resend, פחות אחד לשאר המערכת, ולא יורד מ-2', () => {
    const p = newPace(); learnPace(p, { 'ratelimit-limit': '5' }); expect(p.perSec).toBe(4)
    const q = newPace(); learnPace(q, { 'ratelimit-limit': '2' }); expect(q.perSec).toBe(2)
    const z = newPace(); learnPace(z, null); expect(z).toEqual({ perSec: 2, learned: false })
  })
})

describe('רשימת הקבצים של הקמפיין', () => {
  it('קוראת רק רשומות תקינות מתיקיית הניוזלטר', () => {
    expect(parseAttachments([
      { path: 'newsletter/attachments/c1/1.pdf', name: 'א.pdf', size: 10 },
      { path: 'gilyonot/x/gilyon.pdf', name: 'ב.pdf', size: 10 },
      { path: 'newsletter/attachments/c1/2.pdf', name: 'ג.pdf' },
      null,
    ])).toEqual([{ path: 'newsletter/attachments/c1/1.pdf', name: 'א.pdf', size: 10 }])
    expect(parseAttachments(null)).toEqual([])
  })

  it('שם קובץ בטוח שומר עברית ומחליף את הסיומת', () => {
    expect(safeFileName('גיליון ויחי.PDF', 'pdf')).toBe('גיליון ויחי.pdf')
    expect(safeFileName('a/b:"c".pdf', 'pdf')).toBe('a b c.pdf')
    expect(safeFileName('.pdf', 'pdf')).toBe('קובץ.pdf')
  })

  it('מגבלת הגודל למייל כוללת את הגידול של base64', () => {
    expect(fitsInMail(29 * 1024 * 1024)).toBe(true)
    expect(fitsInMail(31 * 1024 * 1024)).toBe(false)
  })
})
