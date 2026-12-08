import { describe, it, expect, vi, beforeEach } from 'vitest'

// תמלול הקלטות הכנס: איתור ההקלטות לפי מזהה שיחה, הצעת יישוב, ושמירה על תיקון ידני.
const stt = vi.fn()
vi.mock('@/lib/elevenStt', () => ({ transcribeHebrewDetailed: (...a: unknown[]) => stt(...a) }))
vi.mock('@/lib/apiAuth', () => ({ getServiceClient: () => null }))
vi.mock('@/lib/govData', () => ({ getCities: async () => [] }))

import { groupRecordings, suggestCity, transcribeRegistration } from './conferenceTranscribe'
import type { ConfRegistration } from './conference'

const CITIES = ['ירושלים', 'בני ברק', 'בית שמש', 'ביתר עילית', 'מודיעין עילית', 'אשדוד']

function reg(over: Partial<ConfRegistration> = {}): ConfRegistration {
  return {
    id: 'r1', call_id: 'c1', phone: '0501234567', caller_phone: '', name_audio: '17791', city_audio: '17791', name_text: '', city_text: '',
    terms_accepted_at: '', created_at: '', updated_at: '', name_file_id: '', city_file_id: '', name_storage: '', city_storage: '',
    name_transcript: null, city_transcript: null, city_suggested: '', transcribed_at: null, transcribe_error: '', reviewed_at: null, reviewed_by: '',
    ...over,
  }
}

// מסד מדומה: אחסון + עדכון שורה
function fakeDb() {
  const patches: Record<string, unknown>[] = []
  const db = {
    storage: { from: () => ({
      download: async () => ({ data: new Blob([new Uint8Array(800)]), error: null }),
      upload: async () => ({ error: null }),
    }) },
    from: () => ({
      update: (p: Record<string, unknown>) => { patches.push(p); return { eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }), then: (f: (v: unknown) => void) => f({ error: null }) }) } },
    }),
  }
  return { db: db as never, patches }
}

beforeEach(() => { stt.mockReset() })

describe('איתור ההקלטות בטכנוליין', () => {
  it('לפי מזהה שיחה, הראשונה בזמן = שם; קבצי מערכת ואשפה לא נספרים', () => {
    const m = groupRecordings([
      { name: 'record_2', ivrName: 'B', time: 200, details: { callId: 'c1' } },
      { name: 'record_1', ivrName: 'A', time: 100, details: { callId: 'c1' } },
      { name: 'mm_intro_x', ivrName: 'S', time: 50, details: { callId: 'c1' } },
      { name: 'record_3', ivrName: 'T', time: 10, trash: 1, details: { callId: 'c1' } },
      { name: 'record_4', ivrName: 'X', time: 300, details: { callId: 'c2' } },
    ])
    expect(m.get('c1')).toEqual(['A', 'B'])
    expect(m.get('c2')).toEqual(['X'])
  })
})

describe('הצעת יישוב רשמי', () => {
  it('שגיאות תמלול אופייניות מתאימות ליישוב הנכון', () => {
    expect(suggestCity('ירושלים.', CITIES)).toBe('ירושלים')
    expect(suggestCity('בית שם.', CITIES)).toBe('בית שמש')
    expect(suggestCity('ביתן אילית.', CITIES)).toBe('ביתר עילית')
    expect(suggestCity('', CITIES)).toBe('')
    expect(suggestCity('כן.', CITIES)).toBe('')
  })
})

describe('תמלול נרשם', () => {
  it('נרשם ישן: מזהי הקבצים נמצאים לפי השיחה, השם והעיר ממולאים, היישוב מוצע', async () => {
    stt.mockResolvedValueOnce({ ok: true, text: 'פרלמוטר יואל.' }).mockResolvedValueOnce({ ok: true, text: 'בית שם.' })
    process.env.TECHNOLINE_MATCHMAKERS_API_KEY = 'k'
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(900), { headers: { 'content-type': 'audio/mpeg' } }))
    vi.stubGlobal('fetch', fetchMock)
    const { db, patches } = fakeDb()
    await transcribeRegistration(db, reg(), { byCall: new Map([['c1', ['A', 'B']]]), cities: CITIES })
    vi.unstubAllGlobals(); delete process.env.TECHNOLINE_MATCHMAKERS_API_KEY
    expect(String((fetchMock.mock.calls as unknown as [string][])[0][0])).toContain('audio=A')
    const p = patches.at(-1)!
    expect(p).toMatchObject({
      name_file_id: 'A', city_file_id: 'B', name_transcript: 'פרלמוטר יואל.', city_transcript: 'בית שם.',
      name_text: 'פרלמוטר יואל', city_text: 'בית שמש', city_suggested: 'בית שמש', transcribe_error: '',
    })
    expect(p.transcribed_at).toBeTruthy()
  })

  it('תיקון ידני של המשרד לא נדרס בתמלול חוזר', async () => {
    stt.mockResolvedValue({ ok: true, text: 'משהו אחר' })
    const { db, patches } = fakeDb()
    await transcribeRegistration(db, reg({
      name_file_id: 'A', city_file_id: 'B', name_storage: 's', city_storage: 's',
      name_transcript: 'כהן', name_text: 'כהן משה', city_transcript: 'ירושלים', city_text: 'ירושלים',
    }), { cities: CITIES })
    const p = patches.at(-1)!
    expect(p).not.toHaveProperty('name_text') // נערך ידנית ⇒ נשאר
    expect(p.city_text).toBe('משהו אחר') // לא נערך מאז התמלול ⇒ מתעדכן
  })

  it('הקלטה שקטה = טקסט ריק ולא תקלה; תקלה ב-ElevenLabs = שגיאה וממתין לניסיון חוזר', async () => {
    stt.mockResolvedValueOnce({ ok: true, text: '' }).mockResolvedValueOnce({ ok: true, text: 'אשדוד' })
    const { db, patches } = fakeDb()
    await transcribeRegistration(db, reg({ name_file_id: 'A', city_file_id: 'B', name_storage: 's', city_storage: 's' }), { cities: CITIES })
    expect(patches.at(-1)).toMatchObject({ name_transcript: '', transcribe_error: '', city_text: 'אשדוד' })
    expect(patches.at(-1)).not.toHaveProperty('name_text')

    stt.mockReset(); stt.mockResolvedValue({ ok: false, error: 'ElevenLabs החזיר שגיאה 500' })
    const second = fakeDb()
    await transcribeRegistration(second.db, reg({ name_file_id: 'A', city_file_id: 'B', name_storage: 's', city_storage: 's' }), { cities: CITIES })
    expect(stt).toHaveBeenCalledTimes(6) // 3 ניסיונות לכל הקלטה
    expect(second.patches.at(-1)).toMatchObject({ transcribed_at: null })
    expect(String(second.patches.at(-1)!.transcribe_error)).toContain('תמלול השם')
  })

  it('נרשם בלי שיחה מזוהה ובלי קובץ: תקלה ברורה', async () => {
    const { db, patches } = fakeDb()
    await transcribeRegistration(db, reg({ call_id: null }), { cities: CITIES })
    expect(String(patches.at(-1)!.transcribe_error)).toContain('לא נמצאה')
    expect(stt).not.toHaveBeenCalled()
  })
})
