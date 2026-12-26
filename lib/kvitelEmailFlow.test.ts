import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

// זרימה מלאה של מייל ל-k@: פענוח → ingestKvitel → kvitel_requests + kvitel_request_lines.
// ה-AI כבוי (מחזיר null), כך שנבדק הפענוח לפי תבנית בלבד.
const ai = vi.hoisted(() => ({ result: null as unknown, fileText: null as string | null }))
vi.mock('./kvitelAi', async (orig) => ({
  ...(await orig<typeof import('./kvitelAi')>()),
  askClaudeJson: async () => ai.result,
  // קריאת קובץ ב-AI: ברירת מחדל נכשלת, כדי שה-PDF ייפול לחילוץ הרגיל (pdfjs) כמו בלי מפתח
  claudeFileText: async () => ai.fileText,
}))

import { handleKvitelEmail, reingestKvitelEmail } from './kvitelEmail'
import { audioAttachmentUrl, extractAttachmentTexts, storedAttachmentTexts, unreadAttachments, type KvitelAttachmentText, type UnreadAttachment } from './kvitelAttachments'

type Row = Record<string, unknown>

// מסד מדומה בזיכרון: רק מה ש-handleKvitelEmail ו-ingestKvitel משתמשים בו.
function fakeDb() {
  const tables: Record<string, Row[]> = {}
  let seq = 0
  const t = (name: string) => (tables[name] ??= [])
  const query = (name: string, opts?: { count?: string; head?: boolean }) => {
    const filters: [string, unknown][] = []
    const rows = () => t(name).filter(r => filters.every(([k, v]) => r[k] === v))
    const q = {
      eq: (k: string, v: unknown) => { filters.push([k, v]); return q },
      neq: () => q, gte: () => q, in: () => q, limit: () => q,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
      then: (res: (v: unknown) => unknown) => res(opts?.count ? { count: rows().length, data: null, error: null } : { data: rows(), error: null }),
    }
    return q
  }
  const db = {
    tables,
    from: (name: string) => ({
      select: (_c?: string, opts?: { count?: string; head?: boolean }) => query(name, opts),
      insert: (input: Row | Row[]) => {
        const list = (Array.isArray(input) ? input : [input]).map(r => ({ id: `${name}-${++seq}`, ...r }))
        if (name === 'kvitel_requests' && list.some(r => r.source_ref && t(name).some(x => x.channel === r.channel && x.source_ref === r.source_ref))) {
          const err = { error: { code: '23505', message: 'duplicate' }, data: null }
          return { select: () => ({ single: async () => err }), then: (res: (v: unknown) => unknown) => res(err) }
        }
        t(name).push(...list)
        const ok = { error: null, data: list[0] }
        return { select: () => ({ single: async () => ok }), then: (res: (v: unknown) => unknown) => res({ error: null }) }
      },
      update: (patch: Row) => ({ eq: async (k: string, v: unknown) => { t(name).filter(r => r[k] === v).forEach(r => Object.assign(r, patch)); return { error: null } } }),
      upsert: async (input: Row[]) => { t(name).push(...input); return { error: null } },
      delete: () => ({ eq: async (k: string, v: unknown) => { tables[name] = t(name).filter(r => r[k] !== v); return { error: null } } }),
    }),
  }
  return db as unknown as SupabaseClient & { tables: Record<string, Row[]> }
}

const mail = (o: Partial<{ messageId: string; subject: string; text: string; attachments: KvitelAttachmentText[]; recordingUrl: string; transcript: string | null; fromEmail: string; mailbox: boolean; unreadFiles: UnreadAttachment[] }>) => ({
  messageId: '<m1@mail>', fromEmail: 'Donor@Gmail.com', fromName: 'משפחת כהן', subject: 'שמות לתפילה', text: '', ...o,
})

describe('מייל ל-k@ נקלט כבקשת קוויטל', () => {
  let db: ReturnType<typeof fakeDb>
  beforeEach(() => { db = fakeDb() })

  it('בן: נוצרת בקשה עם השורה ופרטי הבקשה', async () => {
    const r = await handleKvitelEmail(db, mail({ text: 'משה בן יהודית - לרפואה שלימה' }))
    expect(r.ok).toBe(true)
    expect(r.requestId).toBeTruthy()
    const [req] = db.tables.kvitel_requests
    expect(req).toMatchObject({ channel: 'email', source_ref: '<m1@mail>', contact_email: 'donor@gmail.com', contact_name: 'משפחת כהן' })
    expect(String(req.raw_text)).toContain('משה בן יהודית')
    expect(db.tables.kvitel_request_lines.map(l => [l.request_id, l.name, l.relation, l.parent_name, l.request_type]))
      .toEqual([[req.id, 'משה', 'ben', 'יהודית', 'refua']])
  })

  it('בת', async () => {
    await handleKvitelEmail(db, mail({ text: 'שרה בת רחל לזיווג הגון' }))
    expect(db.tables.kvitel_request_lines.map(l => [l.name, l.relation, l.parent_name, l.request_type]))
      .toEqual([['שרה', 'bat', 'רחל', 'zivug']])
  })

  it('כמה שמות במייל אחד: בקשה אחת עם כל השורות', async () => {
    await handleKvitelEmail(db, mail({
      subject: 'לרפואה שלימה',
      text: 'שלום רב,\nמשה בן יהודית\nשרה בת רחל - פרנסה\nיעקב בן לאה, דוד בן מרים\nתודה רבה',
    }))
    expect(db.tables.kvitel_requests).toHaveLength(1)
    expect(db.tables.kvitel_request_lines.map(l => [l.name, l.relation, l.parent_name, l.request_type])).toEqual([
      ['משה', 'ben', 'יהודית', 'refua'],
      ['שרה', 'bat', 'רחל', 'parnasa'],
      ['יעקב', 'ben', 'לאה', 'refua'],
      ['דוד', 'ben', 'מרים', 'refua'],
    ])
  })

  it('מייל בלי פורמט "X בן/בת Y": לא נוצרת בקשה', async () => {
    const r = await handleKvitelEmail(db, mail({ subject: 'שאלה', text: 'שלום, מתי נוסעים לציון? תודה' }))
    expect(r).toEqual({ ok: true, skipped: 'no-names' })
    expect(db.tables.kvitel_requests ?? []).toHaveLength(0)
  })

  it('מייל כפול (אותו message-id שוב): לא נוצרת בקשה שנייה', async () => {
    const m = mail({ text: 'משה בן יהודית - לרפואה' })
    const first = await handleKvitelEmail(db, m)
    const second = await handleKvitelEmail(db, m)
    expect(first.requestId).toBeTruthy()
    expect(second).toEqual({ ok: true, duplicate: true })
    expect(db.tables.kvitel_requests).toHaveLength(1)
    expect(db.tables.kvitel_request_lines).toHaveLength(1)
  })

  it('שני מיילים שונים: שתי בקשות נפרדות', async () => {
    await handleKvitelEmail(db, mail({ messageId: '<a@x>', text: 'משה בן יהודית' }))
    await handleKvitelEmail(db, mail({ messageId: '<b@x>', text: 'שרה בת רחל' }))
    expect(db.tables.kvitel_requests).toHaveLength(2)
  })
})

// קובץ Word מינימלי: כל שורה פסקה, ושורה אחת בטבלה (תאים נפרדים).
async function docx(paragraphs: string[], table: string[][] = []) {
  const { default: JSZip } = await import('jszip')
  const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t.replace(/&/g, '&amp;')}</w:t></w:r></w:p>`
  const rows = table.map(r => `<w:tr>${r.map(c => `<w:tc>${p(c)}</w:tc>`).join('')}</w:tr>`).join('')
  const zip = new JSZip()
  zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${paragraphs.map(p).join('')}${rows ? `<w:tbl>${rows}</w:tbl>` : ''}</w:body></w:document>`)
  return zip.generateAsync({ type: 'nodebuffer' })
}

const names = (db: ReturnType<typeof fakeDb>) =>
  (db.tables.kvitel_request_lines ?? []).map(l => `${l.name} ${l.relation === 'bat' ? 'בת' : 'בן'} ${l.parent_name}`)

describe('מייל מועבר ל-k@', () => {
  let db: ReturnType<typeof fakeDb>
  beforeEach(() => { db = fakeDb() })

  it('העברה מ-Gmail: השמות שאחרי כותרת ההעברה נקלטים', async () => {
    const r = await handleKvitelEmail(db, mail({
      subject: 'Fwd: שמות לתפילה',
      text: '\n\n---------- Forwarded message ---------\nמאת: יוסף לוי <y@gmail.com>\nDate: Thu, 14 Nov 2026 at 10:02\nSubject: שמות לתפילה\nTo: <bakashot@chasamsofer.info>\n\n\nמשה בן יהודית\nשרה בת רחל - לזיווג\n',
    }))
    expect(r.requestId).toBeTruthy()
    expect(names(db)).toEqual(['משה בן יהודית', 'שרה בת רחל'])
  })

  it('העברה מהתיבה הישנה: הפונה הוא השולח המקורי ולא התיבה', async () => {
    await handleKvitelEmail(db, mail({
      fromEmail: 'k6056157010@gmail.com', fromName: 'קוויטלעך', subject: 'Fwd: קוויטל לציון',
      text: '---------- Forwarded message ---------\nמאת: Ploni A <ploni@example.com>\nDate: יום ד׳, 9 בדצמ׳ 2026 ב-0:02\nSubject: קוויטל לציון\nTo: <k6056157010@gmail.com>\n\n\nמשה בן יהודית - לרפואה\n',
    }))
    expect(names(db)).toEqual(['משה בן יהודית'])
    expect(db.tables.kvitel_requests[0]).toMatchObject({ contact_email: 'ploni@example.com', contact_name: 'Ploni A' })
  })

  it('העברה מ-Outlook (FW ו-Original Message): נקלט', async () => {
    await handleKvitelEmail(db, mail({
      subject: 'FW: בקשה',
      text: '-----Original Message-----\nFrom: a@b.com\nSent: Monday\nTo: k@chasamsofer.info\nSubject: בקשה\n\nיעקב בן לאה',
    }))
    expect(names(db)).toEqual(['יעקב בן לאה'])
  })

  it('תשובה (לא העברה): הטקסט המצוטט לא נקלט', async () => {
    const r = await handleKvitelEmail(db, mail({
      subject: 'Re: שאלה',
      text: 'תודה רבה\n\n-----Original Message-----\nFrom: a@b.com\n\nמשה בן יהודית',
    }))
    expect(r).toEqual({ ok: true, skipped: 'no-names' })
  })

  it('העברה בלי שמות: לא נוצרת בקשה', async () => {
    const r = await handleKvitelEmail(db, mail({
      subject: 'Fwd: קבלה',
      text: '---------- Forwarded message ---------\nFrom: a@b.com\nSubject: קבלה\n\nמצורפת קבלה על התרומה, תודה',
    }))
    expect(r).toEqual({ ok: true, skipped: 'no-names' })
  })
})

describe('קובץ מצורף במייל ל-k@', () => {
  let db: ReturnType<typeof fakeDb>
  beforeEach(() => { db = fakeDb() })
  const wordFile = async (paras: string[], table: string[][] = []) =>
    extractAttachmentTexts([{ filename: 'שמות.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: await docx(paras, table) }])

  it('קובץ Word בלבד (גוף ריק): השמות מהקובץ נקלטים', async () => {
    const r = await handleKvitelEmail(db, mail({
      text: 'מצורף קובץ',
      attachments: await wordFile(['רשימת שמות', 'משה בן יהודית'], [['שרה', 'בת', 'רחל']]),
    }))
    expect(r.requestId).toBeTruthy()
    expect(names(db)).toEqual(['משה בן יהודית', 'שרה בת רחל'])
    const raw = String(db.tables.kvitel_requests[0].raw_text)
    expect(raw).toContain('[קובץ מצורף: שמות.docx]')
  })

  it('גוף וקובץ יחד: בקשה אחת עם כל השמות', async () => {
    await handleKvitelEmail(db, mail({ text: 'דוד בן מרים', attachments: await wordFile(['משה בן יהודית']) }))
    expect(db.tables.kvitel_requests).toHaveLength(1)
    expect(names(db)).toEqual(['דוד בן מרים', 'משה בן יהודית'])
  })

  it('גוף וקובץ בלי שמות: לא נוצרת בקשה', async () => {
    const r = await handleKvitelEmail(db, mail({ subject: 'קבלה', text: 'מצורף', attachments: await wordFile(['קבלה מספר 12']) }))
    expect(r).toEqual({ ok: true, skipped: 'no-names' })
    expect(db.tables.kvitel_requests ?? []).toHaveLength(0)
  })

  it('כפילות עם קובץ: אותו message-id לא נקלט פעמיים', async () => {
    const m = mail({ text: '', attachments: await wordFile(['משה בן יהודית']) })
    await handleKvitelEmail(db, m)
    expect(await handleKvitelEmail(db, m)).toEqual({ ok: true, duplicate: true })
    expect(db.tables.kvitel_requests).toHaveLength(1)
  })

  it('מייל מועבר עם בקשה בגוף וקובץ Word, בסנכרון: השמות והבקשה נקלטים', async () => {
    const r = await reingestKvitelEmail(db, mail({
      subject: 'Fwd: קויטל יב חשון',
      text: '---------- Forwarded message ---------\nFrom: יוסי <y@gmail.com>\nSubject: קויטל\n\nדוד בן מרים - לרפואה שלימה',
      attachments: await wordFile(['קויטל יב חשון'], [['משה', 'בן', 'יהודית'], ['שרה', 'בת', 'רחל']]),
    }))
    expect(r).toMatchObject({ ok: true, created: true, lines: 3 })
    expect(db.tables.kvitel_request_lines.map(l => [l.name, l.relation, l.parent_name, l.request_type]))
      .toEqual([['דוד', 'ben', 'מרים', 'refua'], ['משה', 'ben', 'יהודית', ''], ['שרה', 'bat', 'רחל', '']])
    expect(String(db.tables.kvitel_requests[0].raw_text)).toContain('[קובץ מצורף: שמות.docx]')
  })

  it('אותו מייל עם message-id אחר (עותק או העברה חוזרת): לא נוצרת בקשה שנייה', async () => {
    const attachments = await wordFile(['משה בן יהודית'])
    await handleKvitelEmail(db, mail({ messageId: '<a@mail>', attachments }))
    expect(await handleKvitelEmail(db, mail({ messageId: '<b@mail>', attachments }))).toEqual({ ok: true, duplicate: true })
    expect(await reingestKvitelEmail(db, mail({ messageId: '<c@mail>', attachments }))).toMatchObject({ ok: true, created: false })
    expect(db.tables.kvitel_requests).toHaveLength(1)
    expect(db.tables.kvitel_request_lines).toHaveLength(1)
  })

  it('אותו תוכן משולח אחר: בקשה נפרדת', async () => {
    const attachments = await wordFile(['משה בן יהודית'])
    await handleKvitelEmail(db, mail({ messageId: '<a@mail>', attachments }))
    await handleKvitelEmail(db, mail({ messageId: '<b@mail>', fromEmail: 'other@gmail.com', attachments }))
    expect(db.tables.kvitel_requests).toHaveLength(2)
  })

  it('יותר מ-40 שמות: אף שם לא אובד, הבקשה מתפצלת ל-40 + 5 (השנייה עם #2)', async () => {
    const abc = 'אבגדהוזחטיכלמנסעפצקרשת'
    const many = Array.from({ length: 45 }, (_, i) => `משה${abc[i % 22]}${abc[Math.floor(i / 22)]} בן יהודית`)
    await handleKvitelEmail(db, mail({ attachments: await wordFile(many) }))
    expect(db.tables.kvitel_request_lines).toHaveLength(45)
    expect(db.tables.kvitel_requests.map(r => r.source_ref).sort()).toEqual(['<m1@mail>', '<m1@mail>#2'])
    const sizes = db.tables.kvitel_requests.map(r => db.tables.kvitel_request_lines.filter(l => l.request_id === r.id).length).sort((a, b) => a - b)
    expect(sizes).toEqual([5, 40])
  })

  it('ניסיון חוזר של מייל גדול: בלי כפילות בבקשות ובשורות', async () => {
    const abc = 'אבגדהוזחטיכלמנסעפצקרשת'
    const many = Array.from({ length: 45 }, (_, i) => `משה${abc[i % 22]}${abc[Math.floor(i / 22)]} בן יהודית`)
    const m = mail({ attachments: await wordFile(many) })
    await handleKvitelEmail(db, m)
    expect(await handleKvitelEmail(db, m)).toEqual({ ok: true, duplicate: true })
    expect(db.tables.kvitel_requests).toHaveLength(2)
    expect(db.tables.kvitel_request_lines).toHaveLength(45)
  })

  it('קובץ PDF: הטקסט נקרא', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib')
    const pdf = await PDFDocument.create()
    const page = pdf.addPage()
    const font = await pdf.embedFont(StandardFonts.Helvetica)
    page.drawText('Names list', { x: 50, y: 700, font })
    page.drawText('second line', { x: 50, y: 680, font })
    const [got] = await extractAttachmentTexts([{ filename: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) }])
    expect(got.text).toContain('Names list')
    expect(got.text).toContain('second line')
  })

  it('קובץ טקסט וקובץ שאינו נקרא: הטקסט נקלט, התמונה מדולגת', async () => {
    const got = await extractAttachmentTexts([
      { filename: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('רבקה בת שרה') },
      { filename: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([1, 2, 3]) },
      { filename: 'bad.docx', mimeType: '', buffer: Buffer.from('not a zip') },
    ])
    expect(got).toEqual([{ filename: 'a.txt', text: 'רבקה בת שרה' }])
  })

  it('תמונה וסריקה: נקראות ב-AI; לוגו קטן לא נשלח', async () => {
    const seen: string[] = []
    const read = async (f: { filename: string }) => { seen.push(f.filename); return f.filename === 'kvitel.jpg' ? 'משה בן שרה - לרפואה' : null }
    const got = await extractAttachmentTexts([
      { filename: 'kvitel.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(40_000) },
      { filename: 'image001.png', mimeType: 'image/png', buffer: Buffer.alloc(5_000) },
    ], read)
    expect(got).toEqual([{ filename: 'kvitel.jpg', text: 'משה בן שרה - לרפואה' }])
    expect(seen).toEqual(['kvitel.jpg'])
  })

  it('PDF: הטקסט מה-AI קודם; כשה-AI נכשל נופלים ל-pdfjs', async () => {
    const { PDFDocument, StandardFonts } = await import('pdf-lib')
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText('from pdfjs', { x: 50, y: 700, font: await pdf.embedFont(StandardFonts.Helvetica) })
    const buffer = Buffer.from(await pdf.save())
    const [viaAi] = await extractAttachmentTexts([{ filename: 'a.pdf', mimeType: 'application/pdf', buffer }], async () => 'רחל בת לאה')
    expect(viaAi.text).toBe('רחל בת לאה')
    const [fallback] = await extractAttachmentTexts([{ filename: 'a.pdf', mimeType: 'application/pdf', buffer }], async () => null)
    expect(fallback.text).toContain('from pdfjs')
  })
})

describe('splitForAi', () => {
  it('טקסט קצר = מקטע אחד; ארוך מתחלק בגבול שורה בלי לאבד שורות', async () => {
    const { splitForAi } = await import('./kvitelEmail')
    expect(splitForAi('משה בן שרה')).toEqual(['משה בן שרה'])
    const lines = Array.from({ length: 300 }, (_, i) => `אדם${i} בן שרה - לרפואה שלמה`)
    const chunks = splitForAi(lines.join('\n'))
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.join('\n').split('\n')).toEqual(lines)
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(3500)
  })
})

describe('קליטה מחדש של מייל (reingestKvitelEmail)', () => {
  let db: ReturnType<typeof fakeDb>
  beforeEach(() => { db = fakeDb() })

  it('מייל שלא נקלט: נוצרת בקשה', async () => {
    const r = await reingestKvitelEmail(db, mail({ text: 'משה בן יהודית - לרפואה שלימה' }))
    expect(r).toMatchObject({ ok: true, created: true, lines: 1 })
    expect(db.tables.kvitel_requests).toHaveLength(1)
  })

  it('מייל שכבר נקלט: אותה בקשה, השורות מוחלפות, בלי כפילות', async () => {
    await handleKvitelEmail(db, mail({ text: 'משה בן יהודית' }))
    const [req] = db.tables.kvitel_requests
    const r = await reingestKvitelEmail(db, mail({ text: 'משה בן יהודית\nשרה בת רחל' }))
    expect(r).toMatchObject({ ok: true, created: false, requestId: req.id, lines: 2 })
    expect(db.tables.kvitel_requests).toHaveLength(1)
    expect(db.tables.kvitel_request_lines.map(l => [l.request_id, l.name])).toEqual([[req.id, 'משה'], [req.id, 'שרה']])
  })

  it('פעמיים ברצף: עדיין בקשה אחת ושורה אחת לכל שם', async () => {
    await reingestKvitelEmail(db, mail({ text: 'משה בן יהודית' }))
    await reingestKvitelEmail(db, mail({ text: 'משה בן יהודית' }))
    expect(db.tables.kvitel_requests).toHaveLength(1)
    expect(db.tables.kvitel_request_lines).toHaveLength(1)
  })

  it('בקשה שכבר נשלחה לציון: לא נקלטת מחדש', async () => {
    await handleKvitelEmail(db, mail({ text: 'משה בן יהודית' }))
    db.tables.kvitel_requests[0].status = 'done'
    const r = await reingestKvitelEmail(db, mail({ text: 'שרה בת רחל' }))
    expect(r.ok).toBe(false)
    expect(db.tables.kvitel_request_lines.map(l => l.name)).toEqual(['משה'])
  })

  it('מייל בלי שמות: noNames, ולא נוצרת בקשה', async () => {
    const r = await reingestKvitelEmail(db, mail({ text: 'שלום, תודה רבה' }))
    expect(r).toMatchObject({ ok: false, noNames: true })
    expect(db.tables.kvitel_requests ?? []).toHaveLength(0)
  })
})

describe('שאלון טלפוני עם הקלטה מצורפת (ידע פון)', () => {
  let db: ReturnType<typeof fakeDb>
  beforeEach(() => { db = fakeDb() })
  const rec = 'https://x.supabase.co/storage/v1/object/public/documents/mail/a/0_rec.wav'
  const yeda = (text: string, transcript?: string | null) =>
    mail({ subject: 'התקבל נתון חדש בשלוחת שאלון 1.1.5.2-קוויטל', text, recordingUrl: rec, ...(transcript !== undefined ? { transcript } : {}) })

  it('השם רק מתמלול ElevenLabs: "שם:" של ידע פון בגוף המייל לא נקלט', async () => {
    const r = await handleKvitelEmail(db, yeda('שם: משה בן יהודית', 'why the same sky the recession'))
    expect(r).toMatchObject({ ok: true, status: 'review' })
    const [req] = db.tables.kvitel_requests
    expect(req).toMatchObject({ status: 'review', recording_url: rec })
    expect(String(req.note)).toContain('יש להאזין להקלטה')
    expect(db.tables.kvitel_request_lines ?? []).toHaveLength(0)
  })

  it('תמלול עם שם: השם והבקשה נקלטים, מסומנים לבדיקה מול ההקלטה, והתמלול נשמר', async () => {
    await handleKvitelEmail(db, yeda('שם: סיפור אהבה סגול', 'משה בן יהודית לרפואה שלמה'))
    const [req] = db.tables.kvitel_requests
    expect(req).toMatchObject({ status: 'review', recording_url: rec })
    expect(db.tables.kvitel_request_lines).toHaveLength(1)
    expect(db.tables.kvitel_request_lines[0]).toMatchObject({ name: 'משה', parent_name: 'יהודית', request_type: 'refua', flagged: true })
    expect(String(db.tables.kvitel_request_lines[0].flag_reason)).toContain('ElevenLabs')
    expect(String(req.raw_text)).toContain('[תמלול ההקלטה]\nמשה בן יהודית לרפואה שלמה')
    expect(String(req.note)).toContain('שאלון טלפוני')
  })

  it('התמלול נכשל (או ההקלטה לא נטענה): נקלט לבדיקה עם הסבר, בלי שורות', async () => {
    await handleKvitelEmail(db, yeda('שם: x', null))
    // בלי תמלול מוכן: מנסה לתמלל, ההקלטה לא נטענת (אין דלי במסד המדומה)
    await handleKvitelEmail(db, { ...yeda('שם: x'), messageId: '<m2@mail>' })
    expect(db.tables.kvitel_requests).toHaveLength(2)
    for (const req of db.tables.kvitel_requests) expect(String(req.note)).toContain('התמלול ב-ElevenLabs נכשל')
    expect(db.tables.kvitel_request_lines ?? []).toHaveLength(0)
  })

  it('הפונה מזוהה לפי טלפון המתקשר, ולא כולם תחת noreply של ידע פון', async () => {
    await handleKvitelEmail(db, { ...yeda('טלפון: 0556730186\nשם: x', 'דוד בן שרה'), fromEmail: 'noreply@yeda-phone.co.il' })
    expect(db.tables.kvitel_requests[0]).toMatchObject({ contact_phone: '0556730186', contact_email: null })
  })

  it('אותו שאלון פעמיים: בקשה אחת', async () => {
    await handleKvitelEmail(db, yeda(''))
    await handleKvitelEmail(db, yeda(''))
    expect(db.tables.kvitel_requests).toHaveLength(1)
  })

  it('קליטה מחדש של בקשה ריקה קיימת: ההקלטה נוספת לאותה בקשה', async () => {
    await handleKvitelEmail(db, yeda(''))
    db.tables.kvitel_requests[0].recording_url = null
    const r = await reingestKvitelEmail(db, yeda(''))
    expect(r).toMatchObject({ ok: true, created: false })
    expect(db.tables.kvitel_requests).toHaveLength(1)
    expect(db.tables.kvitel_requests[0].recording_url).toBe(rec)
  })

  it('מייל בלי שם ובלי הקלטה: עדיין לא נוצרת בקשה', async () => {
    const r = await handleKvitelEmail(db, mail({ text: 'שם:' }))
    expect(r).toMatchObject({ ok: true, skipped: 'no-names' })
  })
})

describe('audioAttachmentUrl', () => {
  it('מוצא WAV לפי סוג או סיומת, ומדלג על קובץ בלי כתובת', () => {
    expect(audioAttachmentUrl([{ filename: 'a.pdf', mimeType: 'application/pdf', url: 'p' }, { filename: 'r.wav', mimeType: 'application/octet-stream', url: 'w' }])).toBe('w')
    expect(audioAttachmentUrl([{ filename: 'r', mimeType: 'audio/x-wav', url: null }])).toBeNull()
  })
})

describe('storedAttachmentTexts', () => {
  it('מוריד מהדלי רק קובץ שאפשר לקרוא, לפי נתיב האחסון, ומחלץ ממנו טקסט', async () => {
    const paths: string[] = []
    const db = { storage: { from: (b: string) => ({ download: async (p: string) => {
      paths.push(`${b}:${p}`)
      return { data: new Blob(['אברהם בן שרה']), error: null }
    } }) } }
    const out = await storedAttachmentTexts(db, [
      { filename: 'k.txt', mimeType: 'text/plain', url: 'https://x/storage/v1/object/public/documents/mail/m/0.txt' },
      { filename: 'r.wav', mimeType: 'audio/wav', url: 'https://x/storage/v1/object/public/documents/mail/m/1.wav' },
      { filename: 'big.pdf', mimeType: 'application/pdf', url: 'u', size: 9e6 },
    ])
    expect(paths).toEqual(['documents:mail/m/0.txt'])
    expect(out).toEqual([{ filename: 'k.txt', text: 'אברהם בן שרה' }])
  })
})

describe('מייל ל-k@ שלא נאבד בשקט (נתוני דמה)', () => {
  let db: ReturnType<typeof fakeDb>
  beforeEach(() => { db = fakeDb(); ai.result = null })
  const box = (o: Parameters<typeof mail>[0]) => mail({ mailbox: true, ...o })

  it('בלי שם, כשל AI: נקלט לבדיקה ידנית עם המקור והשולח', async () => {
    const r = await handleKvitelEmail(db, box({ subject: 'בקשה', text: 'נא להתפלל על הבן שלי' }))
    expect(r).toMatchObject({ ok: true, status: 'review' })
    const [req] = db.tables.kvitel_requests
    expect(String(req.note)).toContain('לבדיקה ידנית')
    expect(String(req.note)).toContain('ה-AI נכשל')
    expect(String(req.raw_text)).toContain('נא להתפלל על הבן שלי')
    expect(String(req.raw_text)).toContain('<Donor@Gmail.com>')
    expect(db.tables.kvitel_request_lines ?? []).toHaveLength(0)
  })

  it('בלי שם, ה-AI ענה ואין שמות: נקלט לבדיקה ידנית עם סיבה אחרת', async () => {
    ai.result = { lines: [] }
    await handleKvitelEmail(db, box({ subject: 'בקשה', text: 'נא להתפלל על הבן שלי' }))
    expect(String(db.tables.kvitel_requests[0].note)).toContain('לא זוהו שמות')
    expect(db.tables.kvitel_requests[0].status).toBe('review')
  })

  it('אותו מייל בלי mailbox (תיבה אחרת, לפי נושא): בלי שם לא נקלט', async () => {
    const r = await handleKvitelEmail(db, mail({ subject: 'קויטל', text: 'שאלה כללית' }))
    expect(r).toEqual({ ok: true, skipped: 'no-names' })
    expect(db.tables.kvitel_requests ?? []).toHaveLength(0)
  })

  it('תשובה אוטומטית ו"תודה" בלבד: נקלטות כמבוטלות, כדי שכל מייל ל-k@ יופיע במערכת', async () => {
    for (const m of [
      box({ messageId: '<a>', fromEmail: 'mailer-daemon@x.com', text: 'Delivery failed' }),
      box({ messageId: '<b>', subject: 'Re: שמות', text: 'תודה רבה!\n> משה בן שרה' }),
    ]) {
      expect(await handleKvitelEmail(db, m)).toMatchObject({ ok: true, status: 'cancelled' })
    }
    const rows = db.tables.kvitel_requests
    expect(rows).toHaveLength(2)
    expect(rows.every(r => r.status === 'cancelled')).toBe(true)
    expect(String(rows[0].note)).toContain('סוג: תשובה אוטומטית')
  })

  it('תמונה גדולה בלבד: נקלט לבדיקה ידנית עם שם הקובץ והכתובת', async () => {
    const files = unreadAttachments([{ filename: 'kvitel.jpg', mimeType: 'image/jpeg', url: 'https://x/mail/m/0.jpg', size: 900_000 }], [])
    const r = await handleKvitelEmail(db, box({ text: '', unreadFiles: files }))
    expect(r.status).toBe('review')
    const raw = String(db.tables.kvitel_requests[0].raw_text)
    expect(raw).toContain('[קבצים שלא נקראו]')
    expect(raw).toContain('kvitel.jpg https://x/mail/m/0.jpg')
  })

  it('doc, xls וקובץ גדול מדי: כולם נרשמים כלא נקראו, וההקלטה לא', () => {
    const got = unreadAttachments([
      { filename: 'a.doc', mimeType: 'application/msword' }, { filename: 'b.xls', mimeType: 'application/vnd.ms-excel' },
      { filename: 'big.pdf', mimeType: 'application/pdf', size: 9e6 }, { filename: 'r.wav', mimeType: 'audio/wav' },
      { filename: 'ok.txt', mimeType: 'text/plain' },
    ], [{ filename: 'ok.txt', text: 'x' }])
    expect(got.map(f => f.filename)).toEqual(['a.doc', 'b.xls', 'big.pdf'])
  })

  it('שמות בגוף ותמונה גדולה: נקלט עם השמות, מסומן לבדיקה, והקובץ מצוין', async () => {
    const files = unreadAttachments([{ filename: 'kvitel.jpg', mimeType: 'image/jpeg', size: 900_000 }], [])
    await handleKvitelEmail(db, box({ text: 'משה בן יהודית', unreadFiles: files }))
    const [req] = db.tables.kvitel_requests
    expect(req.status).toBe('review')
    expect(String(req.note)).toContain('קבצים שלא נקראו: kvitel.jpg')
    expect(db.tables.kvitel_request_lines).toHaveLength(1)
  })

  it('לוגו קטן בחתימה לא מסמן לבדיקה כשיש שמות', async () => {
    const files = unreadAttachments([{ filename: 'logo.png', mimeType: 'image/png', size: 4000 }], [])
    await handleKvitelEmail(db, box({ text: 'משה בן יהודית', unreadFiles: files }))
    expect(String(db.tables.kvitel_requests[0].note)).not.toContain('קבצים שלא נקראו')
    expect(String(db.tables.kvitel_requests[0].raw_text)).not.toContain('logo.png')
  })

  it('תשובה (Re:) עם ציטוט: נקלטת רק התוכן החדש', async () => {
    await handleKvitelEmail(db, box({ subject: 'Re: קויטל', text: 'דוד בן לאה\n\nOn Mon, 3 Nov 2026 someone wrote:\n> משה בן שרה' }))
    expect(names(db)).toEqual(['דוד בן לאה'])
  })

  it('ניסיון חוזר של מייל ידני: בלי כפילות', async () => {
    const m = box({ subject: 'בקשה', text: 'נא להתפלל על הבן שלי' })
    await handleKvitelEmail(db, m)
    expect(await handleKvitelEmail(db, m)).toEqual({ ok: true, duplicate: true })
    expect(db.tables.kvitel_requests).toHaveLength(1)
  })

  it('סנכרון (reingest) של מייל ישן בלי שם נקלט לבדיקה ידנית', async () => {
    const r = await reingestKvitelEmail(db, box({ subject: 'בקשה', text: 'נא להתפלל' }))
    expect(r).toMatchObject({ ok: true, created: true, lines: 0 })
    expect(db.tables.kvitel_requests[0].status).toBe('review')
  })

  it('AI עם יותר מ-40 שמות: לא נחתך', async () => {
    ai.result = { lines: Array.from({ length: 42 }, (_, i) => ({ name: `שם${'אבגדהוזחטיכלמנסעפצקרשת'[i % 22]}${'אבגדה'[Math.floor(i / 22)]}`, relation: 'ben', parentName: 'לאה', requestType: '' })) }
    await handleKvitelEmail(db, box({ subject: 'שמות', text: 'רשימה בטקסט חופשי בלי תבנית' }))
    expect(db.tables.kvitel_request_lines).toHaveLength(42)
  })
})
