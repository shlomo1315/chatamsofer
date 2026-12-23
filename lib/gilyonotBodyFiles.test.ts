import { beforeEach, describe, expect, it, vi } from 'vitest'

const ID = '3c3916f2-4a39-41c8-9c93-b1b904b754d3'
const PDF = '11111111-1111-4111-8111-111111111111.pdf'
const DOC = '22222222-2222-4222-8222-222222222222.docx'
const files = new Map<string, Blob>()
let issue: Record<string, unknown>

const chain = (data: unknown): unknown => new Proxy(() => {}, {
  get: (_t, k) => k === 'then' ? (r: (v: unknown) => void) => r({ data, error: null }) : k === 'maybeSingle' || k === 'single' ? async () => ({ data, error: null }) : chain(data),
  apply: () => chain(data),
})
const db = {
  from: (t: string) => chain(t === 'gilyonot_issues' ? issue : null),
  storage: { from: () => ({
    upload: async (p: string, b: Buffer, o: { contentType: string }) => { files.set(p, new Blob([new Uint8Array(b)], { type: o.contentType })); return { error: null } },
    download: async (p: string) => files.has(p) ? { data: files.get(p), error: null } : { data: null, error: { message: 'x' } },
    createSignedUrl: async (p: string) => ({ data: { signedUrl: `https://files.test/${p}` }, error: null }),
  }) },
}
vi.mock('@/lib/apiAuth', () => ({
  requirePermission: async () => ({ userId: 'u1' }),
  forbidden: () => new Response(null, { status: 403 }),
  serverMisconfigured: () => new Response(null, { status: 500 }),
  getServiceClient: () => db,
}))
const send = vi.fn(async (_mail: { html: string; attachments: { filename: string; path: string }[] }) => ({ error: null }))
vi.mock('resend', () => ({ Resend: class { emails = { send } } }))

const { bodyFileHtml, bodyFileName, bodyFiles, nameFromLabel, stripBodyFiles, syncBodyFileLinks } = await import('./gilyonotBodyFiles')
const { sanitizeMailHtml } = await import('./gilyonotRichHtml')
const { loadAttachments, sendGilyonTest } = await import('./gilyonotSender')
const { POST } = await import('@/app/api/admin/gilyonot/issues/[id]/attach/route')
const { GET } = await import('@/app/api/gilyonot/f/[id]/route')

const upload = (name: string, bytes: number[] | string) => {
  const fd = new FormData()
  fd.set('file', new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name))
  return POST(new Request('http://x', { method: 'POST', body: fd }), { params: Promise.resolve({ id: ID }) })
}

beforeEach(() => {
  process.env.RESEND_API_KEY = 'test'
  files.clear(); send.mockClear()
  files.set('gilyonot/1/a.pdf', new Blob(['g']))
  files.set(`gilyonot/files/${PDF}`, new Blob(['%PDF-1'], { type: 'application/pdf' }))
  files.set(`gilyonot/files/${DOC}`, new Blob(['w']))
  issue = { id: ID, title: 'ג', parasha: 'ויחי', subject: 'נושא', status: 'draft', file_path: 'gilyonot/1/a.pdf', file_name: 'a.pdf', file2_path: null, intro: null, design: null, body_html: null, file_size: 1 }
})

describe('קובץ כאלמנט בגוף המייל', () => {
  it('שורד את הניקוי, גם בניקוי חוזר, ומזוהה עם השם שנכתב', () => {
    const clean = sanitizeMailHtml(`<p>שלום</p>${bodyFileHtml(PDF, 'מעיין "חתם" & <סופר>')}`)
    expect(sanitizeMailHtml(clean)).toBe(clean)
    expect(bodyFiles(clean)).toEqual([{ id: PDF, path: `gilyonot/files/${PDF}`, filename: 'מעיין ״חתם״ & סופר.pdf' }])
  })
  it('מזהה לא תקין לא נקרא מהאחסון', () => {
    const evil = '<a href="https://x.co" data-file="../../identity/1.pdf">x</a>'
    expect(bodyFiles(evil)).toEqual([])
    expect(sanitizeMailHtml(evil)).not.toContain('data-file')
  })
  it('שם: הסיומת תמיד של הקובץ, ושם ריק מקבל ברירת מחדל', () => {
    expect(bodyFileName('דף.pdf', DOC)).toBe('דף.docx')
    expect(bodyFileName(' / ', PDF)).toBe('קובץ מצורף.pdf')
  })
  it('טקסט הכפתור ושם הקובץ נפרדים, גם אחרי ניקוי', () => {
    const out = syncBodyFileLinks(sanitizeMailHtml(bodyFileHtml(PDF, 'הכתבה', 'לחצו כאן להורדה')))
    expect(out).toContain('>לחצו כאן להורדה</a>')
    expect(out).toContain(`?n=${encodeURIComponent('הכתבה.pdf')}`)
    expect(bodyFiles(out)[0].filename).toBe('הכתבה.pdf')
  })
  it('אלמנט ישן בלי שם: "לחצו כאן כדי להוריד את" לא נכנס לשם הקובץ', () => {
    const old = `<a href="x" data-file="${PDF}">לחצו כאן כדי להוריד את הכתבה על הכנס</a>`
    expect(bodyFiles(old)[0].filename).toBe('הכתבה על הכנס.pdf')
    expect(nameFromLabel('לחצו כאן')).toBe('לחצו כאן')
    expect(nameFromLabel('להורדת המכתב')).toBe('המכתב')
    expect(nameFromLabel('להוריד')).toBe('להוריד')
    expect(nameFromLabel('מכתב')).toBe('מכתב')
  })
  it('שינוי שם בעורך מעדכן את קישור ההורדה, ושם עם $ לא נשבר', () => {
    const out = syncBodyFileLinks(sanitizeMailHtml(bodyFileHtml(PDF, 'ישן').replaceAll('ישן', () => 'חדש $1')))
    expect(out).toContain(`/api/gilyonot/f/${PDF}?n=${encodeURIComponent('חדש $1.pdf')}`)
    expect(out).not.toContain(encodeURIComponent('ישן'))
    expect(out.match(/href=/g)).toHaveLength(1)
  })
  it('לא נשמר בתבנית, ושאר התוכן נשאר', () => {
    const out = stripBodyFiles(sanitizeMailHtml(`<p>לפני</p>${bodyFileHtml(PDF, 'א')}<p><a href="https://x.co">קישור</a></p>`))
    expect(out).not.toContain('data-file')
    expect(out).toContain('לפני')
    expect(out).toContain('קישור')
  })
})

describe('צירוף למייל', () => {
  it('הקבצים שבגוף מצורפים אחרי הגיליון, כל אחד בשמו ובקישור שלו', async () => {
    issue.body_html = sanitizeMailHtml(bodyFileHtml(PDF, 'מכתב') + bodyFileHtml(DOC, 'טופס') + bodyFileHtml(PDF, 'מכתב'))
    expect(await sendGilyonTest(db as never, issue as never, 'a@b.co')).toEqual({ ok: true })
    const mail = send.mock.calls[0][0]
    expect(mail.attachments).toEqual([
      { filename: 'פרשת ויחי.pdf', path: 'https://files.test/gilyonot/1/a.pdf' },
      { filename: 'מכתב.pdf', path: `https://files.test/gilyonot/files/${PDF}` },
      { filename: 'טופס.docx', path: `https://files.test/gilyonot/files/${DOC}` },
    ])
    expect(mail.html).toContain(`/api/gilyonot/f/${PDF}`)
  })
  it('קובץ שחסר באחסון עוצר את השליחה ולא יוצא מייל בלעדיו', async () => {
    files.delete(`gilyonot/files/${PDF}`)
    const r = await loadAttachments(db as never, { ...issue, body_html: bodyFileHtml(PDF, 'מכתב') } as never)
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('מכתב.pdf') })
  })
})

describe('העלאה והורדה', () => {
  it('PDF, docx ו-doc מתקבלים, וההורדה מחזירה את הקובץ בשם שנכתב', async () => {
    for (const [name, bytes] of [['a.PDF', '%PDF-1.7'], ['b.docx', [0x50, 0x4b, 3, 4]], ['c.doc', [0xd0, 0xcf, 0x11, 0xe0]]] as const) {
      const res = await upload(name, bytes as string)
      expect(res.status).toBe(200)
      const { id } = await res.json()
      const dl = await GET(new Request(`http://x/f/${id}?n=${encodeURIComponent('מכתב')}`), { params: Promise.resolve({ id }) })
      expect(dl.status).toBe(200)
      expect(dl.headers.get('content-disposition')).toContain(encodeURIComponent('מכתב'))
    }
  })
  it('קובץ אחר, גם בשם מתחזה, נדחה; וכך גם בזמן שליחה ומעל מגבלת המייל', async () => {
    expect((await upload('a.exe', 'MZ')).status).toBe(400)
    expect((await upload('a.pdf', '<html>')).status).toBe(400)
    issue.file_size = 31 * 1024 * 1024
    expect((await upload('a.pdf', '%PDF-1')).status).toBe(400)
    issue.file_size = 1; issue.status = 'sending'
    expect((await upload('a.pdf', '%PDF-1')).status).toBe(409)
  })
  it('הורדה עם מזהה לא תקין: 404', async () => {
    const id = '..%2Fsecret.pdf'
    expect((await GET(new Request('http://x/f/a'), { params: Promise.resolve({ id }) })).status).toBe(404)
  })
})
