import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import type { SupabaseClient } from '@supabase/supabase-js'

const deliver = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({ ok: true })))
vi.mock('./sendMail', async orig => ({ ...(await orig<object>()), deliverMail: deliver }))
vi.mock('./scheduledMail', () => ({ cancelGratitudeReminder: vi.fn(async () => {}) }))

import { pickLetterFile, scanAttachment, sniffMime } from './gratitudeScan'
import { handleGratitudeReply } from './inboundGratitude'
import { buildGratitudeBatchLetters } from './gratitudeBatchLetters'
import type { GratitudeLetterRow } from '@/app/api/admin/gratitude/[id]/shared'

const pdf = async (pages: number) => {
  const d = await PDFDocument.create()
  for (let i = 0; i < pages; i++) d.addPage([300, 400]).drawText('x')
  return d.save()
}
const PDF = { filename: 'doc.pdf', mimeType: 'application/pdf', url: 'https://x/storage/v1/object/public/documents/mail/a/doc.pdf' }
const IMG = { filename: 'logo.png', mimeType: 'image/png', url: 'https://x/logo.png' }

function fakeDb(bytes: Uint8Array, prev: { scan_url: string | null } | null = null) {
  const saved: Record<string, unknown>[] = []
  const db = {
    from: (t: string) => {
      const q = {
        select: () => q, eq: () => q,
        maybeSingle: async () => ({ data: t === 'maternity_aids'
          ? { id: 'aid', beneficiary_id: 'ben', beneficiary: { family_name: 'כהן', full_name: 'משה', spouse_name: 'שרה', email: 'a@b.co' } }
          : prev }),
        upsert: async (r: Record<string, unknown>) => { saved.push(r); return { error: null } },
      }
      return q
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([bytes as BlobPart]), error: null }) }) },
  }
  return { db: db as unknown as SupabaseClient, saved }
}

beforeEach(() => { deliver.mockClear() })

describe('בחירת קובץ המכתב', () => {
  it('PDF מזוהה, וקודם ללוגו מהחתימה', () => expect(pickLetterFile([IMG, PDF])).toBe(PDF))
  it('PDF בלי mime תקין מזוהה לפי הסיומת', () =>
    expect(pickLetterFile([{ ...PDF, mimeType: 'application/octet-stream' }])?.filename).toBe('doc.pdf'))
  it('תמונה עדיין נקלטת; קובץ שלא נשמר או מסוג אחר לא', () => {
    expect(pickLetterFile([IMG])).toBe(IMG)
    expect(pickLetterFile([{ ...PDF, url: '' }, { filename: 'a.docx', mimeType: 'application/msword', url: 'u' }])).toBeUndefined()
  })
})

describe('🔴 קליטת מייל עם מכתב PDF ו"תודה רבה" בגוף', () => {
  const ctx = { recipients: [], body: 'תודה רבה\n\n\n\u202bבתאריך יום א׳, 6 בדצמ׳ 2026 ב-9:12 מאת היכל <y@x.info>:', attachments: [PDF] }

  it('נשמר הקובץ, והמשפחה מקבלת בחזרה את המכתב שלה', async () => {
    const bytes = await pdf(2)
    const { db, saved } = fakeDb(bytes)
    expect(await handleGratitudeReply(db, ctx, 'aid')).toBe(true)
    expect(saved[0]).toMatchObject({ source: 'scan', scan_url: PDF.url, body: 'תודה רבה' })
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(1))
    const att = (deliver.mock.calls[0][3] as { contentB64: string }[])[0]
    expect(Buffer.from(att.contentB64, 'base64').equals(Buffer.from(bytes))).toBe(true)
  })

  it('ריצה חוזרת של ה-webhook אינה שולחת אישור שני', async () => {
    const { db } = fakeDb(await pdf(1), { scan_url: PDF.url })
    await handleGratitudeReply(db, ctx, 'aid')
    await new Promise(r => setTimeout(r, 20))
    expect(deliver).not.toHaveBeenCalled()
  })

  it('סימן כיווניות בלבד אינו מכתב', async () => {
    const { db, saved } = fakeDb(await pdf(1))
    expect(await handleGratitudeReply(db, { recipients: [], body: '\u202b\n' }, 'aid')).toBe(false)
    expect(saved).toHaveLength(0)
  })

  it('מכתב ארוך מ-1500 תווים נשמר במלואו', async () => {
    const { db, saved } = fakeDb(await pdf(1))
    const body = 'מילה '.repeat(800).trim()
    await handleGratitudeReply(db, { recipients: [], body }, 'aid')
    expect(saved[0].body).toBe(body)
  })
})

describe('מסירה לנדיב', () => {
  const row = (o: object) => ({ id: 'a', body: 'תודה', signature: null, is_anonymous: false, status: 'received', created_at: '2026-12-23T00:00:00Z', aid: null, ...o }) as GratitudeLetterRow
  const pages = async (letters: GratitudeLetterRow[], bytes: Uint8Array) =>
    (await PDFDocument.load(await buildGratitudeBatchLetters({ letters, filters: {}, loadScan: async () => ({ bytes, mimeType: sniffMime(bytes) }) }))).getPageCount()

  it('הקובץ המרוכז כולל את כל עמודי הסריקה', async () =>
    expect(await pages([row({ scan_url: 'u' }), row({ id: 'b' })], await pdf(3))).toBe(4))
  it('סריקה אנונימית אינה נכנסת — השם מופיע בה', async () =>
    expect(await pages([row({ scan_url: 'u', is_anonymous: true }), row({ id: 'b' })], await pdf(3))).toBe(1))
  it('תמונה נעטפת ל-PDF', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const a = await scanAttachment({ bytes: png, mimeType: sniffMime(png) })
    expect((await PDFDocument.load(Buffer.from(a.contentB64, 'base64'))).getPageCount()).toBe(1)
  })
})
