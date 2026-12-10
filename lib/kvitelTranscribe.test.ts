import { describe, it, expect, vi, beforeEach } from 'vitest'

const stt = vi.hoisted(() => ({ transcribeHebrewDetailed: vi.fn() }))
vi.mock('@/lib/elevenStt', () => stt)

import { audioMime, loadRecording, namesFromTranscript, transcribeRecording, transcriptOf, withTranscript, TRANSCRIPT_MARK } from './kvitelTranscribe'

function fakeDb(file: Blob | null) {
  const download = vi.fn(async () => (file ? { data: file, error: null } : { data: null, error: { message: 'not found' } }))
  return { db: { storage: { from: vi.fn(() => ({ download })) } } as never, download }
}

beforeEach(() => stt.transcribeHebrewDetailed.mockReset())

describe('transcriptOf / withTranscript', () => {
  it('בבקשת מייל התמלול נשמר אחרי גוף המייל ולא דורס אותו', () => {
    const raw = 'הקלטה\n\nתודה רבה'
    const saved = withTranscript(raw, 'email', 'משה בן שרה')
    expect(saved).toBe(`הקלטה\n\nתודה רבה\n\n${TRANSCRIPT_MARK}\nמשה בן שרה`)
    expect(transcriptOf(saved, 'email')).toBe('משה בן שרה')
    expect(transcriptOf(raw, 'email')).toBe('')
  })

  it('תמלול חוזר מחליף את הקודם בלי לשכפל את גוף המייל', () => {
    const once = withTranscript('גוף', 'email', 'א בן ב')
    expect(withTranscript(once, 'email', 'ג בת ד')).toBe(`גוף\n\n${TRANSCRIPT_MARK}\nג בת ד`)
    expect(withTranscript(once, 'email', null)).toBe('גוף')
  })

  it('מייל בלי גוף (רק הקלטה) שומר רק את התמלול', () => {
    expect(transcriptOf(withTranscript(null, 'email', 'משה בן שרה'), 'email')).toBe('משה בן שרה')
  })

  it('בבקשת טלפון raw_text הוא התמלול עצמו', () => {
    expect(withTranscript('ישן', 'phone', 'חדש')).toBe('חדש')
    expect(transcriptOf('חדש', 'phone')).toBe('חדש')
  })
})

describe('audioMime', () => {
  it('סוג הקובץ נקבע לפי הסיומת', () => {
    expect(audioMime('kvitel-mail/abc/rec.mp3')).toEqual({ filename: 'rec.mp3', mime: 'audio/mpeg' })
    expect(audioMime('https://x.supabase.co/storage/v1/object/public/documents/k/a.M4A?t=1')).toEqual({ filename: 'a.M4A', mime: 'audio/mp4' })
    expect(audioMime('k/noext').mime).toBe('audio/wav')
  })
})

describe('loadRecording', () => {
  it('הקלטה של טכנוליין לא נטענת', async () => {
    const { db, download } = fakeDb(new Blob(['x']))
    expect(await loadRecording(db, 'technoline:/rec/1.wav')).toEqual({ error: expect.stringContaining('טכנוליין') })
    expect(download).not.toHaveBeenCalled()
  })

  it('כתובת חיצונית לא נמשכת מהשרת', async () => {
    const { db, download } = fakeDb(new Blob(['x']))
    expect('error' in await loadRecording(db, 'https://evil.example/a.mp3')).toBe(true)
    expect(download).not.toHaveBeenCalled()
  })

  it('צרופת מייל נטענת מהדלי documents לפי הנתיב', async () => {
    const { db, download } = fakeDb(new Blob([new Uint8Array([1, 2, 3])]))
    const res = await loadRecording(db, 'https://x.supabase.co/storage/v1/object/public/documents/kvitel/r.ogg')
    expect(download).toHaveBeenCalledWith('kvitel/r.ogg')
    expect(res).toMatchObject({ filename: 'r.ogg', mime: 'audio/ogg' })
    expect('audio' in res && res.audio.byteLength).toBe(3)
  })

  it('כשל בהורדה מחזיר שגיאה', async () => {
    const { db } = fakeDb(null)
    expect(await loadRecording(db, 'kvitel/r.wav')).toEqual({ error: 'טעינת ההקלטה נכשלה' })
  })
})

describe('transcribeRecording', () => {
  it('שולח ל-ElevenLabs עם סוג הקובץ ומחזיר את הטקסט', async () => {
    stt.transcribeHebrewDetailed.mockResolvedValue({ ok: true, text: 'משה בן שרה לרפואה' })
    const { db } = fakeDb(new Blob([new Uint8Array([1])]))
    expect(await transcribeRecording(db, 'kvitel/r.mp3')).toEqual({ text: 'משה בן שרה לרפואה' })
    expect(stt.transcribeHebrewDetailed).toHaveBeenCalledWith(expect.any(ArrayBuffer), expect.objectContaining({ mimeType: 'audio/mpeg', filename: 'r.mp3' }))
  })

  it('כשל של ElevenLabs מחזיר הודעה ברורה', async () => {
    stt.transcribeHebrewDetailed.mockResolvedValue({ ok: false, error: 'ElevenLabs החזיר שגיאה 500' })
    const { db } = fakeDb(new Blob([new Uint8Array([1])]))
    expect(await transcribeRecording(db, 'kvitel/r.mp3')).toEqual({ error: expect.stringContaining('ElevenLabs') })
  })

  it('הקלטה שקטה אינה תקלה: טקסט ריק', async () => {
    stt.transcribeHebrewDetailed.mockResolvedValue({ ok: true, text: '' })
    const { db } = fakeDb(new Blob([new Uint8Array([1])]))
    expect(await transcribeRecording(db, 'kvitel/r.mp3')).toEqual({ text: '' })
  })
})

describe('namesFromTranscript', () => {
  it('שמות בתבנית מזוהים בלי AI', async () => {
    const ai = vi.fn()
    const lines = await namesFromTranscript('משה בן שרה\nרחל בת לאה', ai)
    expect(lines.map(l => [l.name, l.relation, l.parentName])).toEqual([['משה', 'ben', 'שרה'], ['רחל', 'bat', 'לאה']])
    expect(ai).not.toHaveBeenCalled()
  })

  it('טקסט חופשי עובר לפענוח AI', async () => {
    const ai = vi.fn(async () => ({ lines: [{ name: 'יוסף', relation: 'ben' as const, parentName: 'מרים', requestType: 'refua' as const }], flags: [null] }))
    const lines = await namesFromTranscript('שלום אני רוצה להתפלל על יוסף שהוא הבן של מרים', ai)
    expect(ai).toHaveBeenCalled()
    expect(lines[0]).toMatchObject({ name: 'יוסף', parentName: 'מרים' })
  })
})
