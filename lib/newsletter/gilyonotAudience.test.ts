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
import { sendOneByOne } from './sender'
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
  it('כל מייל יוצא עם הקבצים ומסומן נשלח', async () => {
    const { db, updates } = fakeDb()
    const send = vi.fn().mockResolvedValue({ data: { id: 'rs1' }, error: null })
    const res = await sendOneByOne(db as never, { emails: { send } } as never, 'c1',
      [rec(1), rec(2)], [{ to: 'a1@x.com' }, { to: 'a2@x.com' }] as never, links, 0)
    expect(res).toEqual({ sent: 2, failed: 0 })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0][0].attachments).toEqual(links)
    expect(updates.filter(u => u.patch.status === 'sent').map(u => u.id)).toEqual(['r1', 'r2'])
  })

  it('חסימת קצב עוצרת בלי לספור ניסיון — הנמען נשאר pending לטיק הבא', async () => {
    const { db, updates } = fakeDb()
    const send = vi.fn()
      .mockResolvedValueOnce({ data: { id: 'ok' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { name: 'rate_limit_exceeded', message: 'slow down' } })
    const res = await sendOneByOne(db as never, { emails: { send } } as never, 'c1',
      [rec(1), rec(2), rec(3)], [{}, {}, {}] as never, links, 0)
    expect(res).toEqual({ sent: 1, failed: 0 })
    expect(send).toHaveBeenCalledTimes(2)
    expect(updates.some(u => u.id === 'r2')).toBe(false)
  })

  it('שגיאה אחרת נספרת כניסיון וממשיכים לנמען הבא', async () => {
    const { db, updates } = fakeDb()
    const send = vi.fn()
      .mockResolvedValueOnce({ data: null, error: { name: 'validation_error', message: 'bad' } })
      .mockResolvedValueOnce({ data: { id: 'ok' }, error: null })
    const res = await sendOneByOne(db as never, { emails: { send } } as never, 'c1',
      [rec(1), rec(2)], [{}, {}] as never, links, 0)
    expect(res).toEqual({ sent: 1, failed: 1 })
    expect(updates.find(u => u.id === 'r1')?.patch).toMatchObject({ attempts: 1, status: 'pending' })
  })

  it('עצירה ידנית באמצע נעצרת בבדיקה הבאה', async () => {
    const { db } = fakeDb('paused')
    const send = vi.fn().mockResolvedValue({ data: { id: 'ok' }, error: null })
    const many = Array.from({ length: 30 }, (_, i) => rec(i))
    const res = await sendOneByOne(db as never, { emails: { send } } as never, 'c1',
      many, many.map(() => ({})) as never, links, 0)
    expect(res.sent).toBe(20)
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
