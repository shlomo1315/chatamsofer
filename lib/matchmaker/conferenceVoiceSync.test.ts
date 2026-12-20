import { describe, it, expect, vi, beforeEach } from 'vitest'
import { encodeWav } from './wav'

// מסד ואחסון בזיכרון, ElevenLabs וטכנוליין מדומים.
const settings = new Map<string, string>()
const files = new Map<string, Uint8Array>()
vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: () => ({
      select: () => ({ eq: (_c: string, key: string) => ({ maybeSingle: async () => ({ data: settings.has(key) ? { value: settings.get(key) } : null, error: null }) }) }),
      upsert: async (row: { key: string; value: string }) => { settings.set(row.key, row.value); return { error: null } },
    }),
    storage: {
      from: () => ({
        upload: async (path: string, body: Buffer) => { files.set(path, new Uint8Array(body)); return { error: null } },
        download: async (path: string) => ({ data: files.has(path) ? new Blob([files.get(path)!.slice().buffer]) : null, error: null }),
        remove: async (paths: string[]) => { for (const p of paths) files.delete(p); return { error: null } },
      }),
    },
  }),
}))
let locked = false
vi.mock('@/lib/backupLock', () => ({
  acquireSettingsLock: async () => !locked,
  releaseSettingsLock: async () => {},
}))
const speech = vi.fn()
vi.mock('@/lib/elevenTts', () => ({ generateSpeech: (...a: unknown[]) => speech(...a) }))
const voiceId = vi.fn()
vi.mock('@/lib/telephony/voiceFiles', () => ({ resolveVoiceId: () => voiceId() }))
const upload = vi.fn()
vi.mock('@/lib/telephony/tree', () => ({ uploadRecording: (...a: unknown[]) => upload(...a) }))

import { syncConferenceVoices } from './conferenceVoiceSync'
import { TL_SETTING_KEY, VOICES_SETTING_KEY, VOICE_MESSAGES, parseTlState, parseVoiceMap } from './conferenceVoices'

const wav = () => encodeWav(new Float32Array(8000).map((_, i) => Math.sin(i / 10) * 0.5)).buffer as ArrayBuffer
const map = () => parseVoiceMap(settings.get(VOICES_SETTING_KEY))
const tl = () => parseTlState(settings.get(TL_SETTING_KEY))

beforeEach(() => {
  settings.clear(); files.clear(); locked = false
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  speech.mockReset().mockImplementation(async () => ({ ok: true, audio: wav() }))
  voiceId.mockReset().mockResolvedValue('my-voice-id')
  upload.mockReset().mockResolvedValue({ ok: true, data: {} })
})

describe('הקלטות הכנס: יצירה בקול המשובט והעלאה לטכנוליין', () => {
  it('יוצר בקול "my voice" כל הודעה חסרה מלבד התקנון, ומעלה הכל לשלוחה. הרצה שנייה לא עושה כלום', async () => {
    settings.set(VOICES_SETTING_KEY, JSON.stringify({ intro: 'intro-aaaaaaaaaaaa.wav' }))
    files.set('matchmaker-voice/intro-aaaaaaaaaaaa.wav', new Uint8Array(wav()))

    const r = await syncConferenceVoices('77')
    expect(r).toMatchObject({ ok: true, generated: VOICE_MESSAGES.length - 5, uploaded: VOICE_MESSAGES.length - 4 })
    expect(speech).toHaveBeenCalledWith('הזן מספר נייד וסולמית לסיום, או הקש סולמית לשמירת הנייד שממנו התקשרתם כעת.', { voiceId: 'my-voice-id', outputFormat: 'pcm_8000' })
    expect(speech.mock.calls.map((c) => c[0])).not.toContain('כאן יוקרא תקנון הכנס.')
    // 16.12: ההודעה ובקשת ההקשה של אישור ההשתתפות הן קבצים שאושרו — לא נוצרים. התודות בקול Herzl Ben.
    expect(map().attend_msg).toBeUndefined()
    expect(map().attend_ask).toBeUndefined()
    expect(speech).toHaveBeenCalledWith('תודה, השתתפותכם בכינוס אושרה. בהצלחה!', { voiceId: '6Ijsl5024dyMrE00loVE', outputFormat: 'pcm_8000' })
    expect(map().terms).toBeUndefined()
    expect(map().intro).toBe('intro-aaaaaaaaaaaa.wav') // הקלטה קיימת לא מוחלפת
    expect(upload).toHaveBeenCalledWith('matchmakers', '77', 'mm_intro_aaaaaaaaaaaa', expect.any(ArrayBuffer), 'mm_intro_aaaaaaaaaaaa.wav')
    expect(tl()).toMatchObject({ ext: '77' })
    expect(tl().uploaded).toHaveLength(VOICE_MESSAGES.length - 4)
    expect(tl().error).toBeUndefined()

    speech.mockClear(); upload.mockClear()
    expect(await syncConferenceVoices('77')).toMatchObject({ ok: true, generated: 0, uploaded: 0, ready: VOICE_MESSAGES.length - 4 })
    expect(speech).not.toHaveBeenCalled()
    expect(upload).not.toHaveBeenCalled()
  })

  it('הודעה שנמחקה אחרי שנוצרה לא נוצרת שוב', async () => {
    await syncConferenceVoices('77')
    const m = map(); delete m.thanks
    settings.set(VOICES_SETTING_KEY, JSON.stringify(m))
    speech.mockClear()
    await syncConferenceVoices('77')
    expect(speech).not.toHaveBeenCalled()
    expect(map().thanks).toBeUndefined()
  })

  it('בלי שלוחה ידועה: יוצר, לא מעלה, ומסביר למה', async () => {
    const r = await syncConferenceVoices()
    expect(r.generated).toBe(VOICE_MESSAGES.length - 4)
    expect(upload).not.toHaveBeenCalled()
    expect(r.ok).toBe(false)
    expect(tl().error).toContain('עוד לא ידוע לאיזו שלוחה')
    // שיחה ראשונה קובעת את השלוחה, ומכאן גם הרצה בלי שלוחה מעלה אליה
    await syncConferenceVoices('77')
    expect(tl()).toMatchObject({ ext: '77' })
    expect(tl().error).toBeUndefined()
  })

  it('כשל בטכנוליין נעצר ונשמר להצגה; מה שהועלה נשאר, ובהרצה הבאה ממשיכים', async () => {
    upload.mockResolvedValueOnce({ ok: true, data: {} }).mockResolvedValueOnce({ ok: false, error: 'שגיאה -99' })
    const r = await syncConferenceVoices('77')
    expect(r.ok).toBe(false)
    expect(tl().error).toContain('-99')
    expect(tl().uploaded).toHaveLength(1)
    upload.mockResolvedValue({ ok: true, data: {} })
    expect(await syncConferenceVoices('77')).toMatchObject({ ok: true })
    expect(tl().uploaded).toHaveLength(VOICE_MESSAGES.length - 4)
  })

  it('שלוחה אחרת: מעלים הכל מחדש אליה', async () => {
    await syncConferenceVoices('77')
    upload.mockClear()
    await syncConferenceVoices('88')
    expect(upload).toHaveBeenCalledTimes(VOICE_MESSAGES.length - 4)
    expect(tl().ext).toBe('88')
  })

  it('ElevenLabs נכשל או אין קול: נעצר בלי לשבור, והשיחה ממשיכה בטקסט', async () => {
    speech.mockResolvedValueOnce({ ok: false, error: 'המכסה נגמרה' })
    expect(await syncConferenceVoices('77')).toMatchObject({ ok: false, generated: 0, error: 'המכסה נגמרה' })
    voiceId.mockResolvedValue(null)
    expect((await syncConferenceVoices('77')).error).toContain('my voice')
  })

  it('מופע אחר כבר רץ: מדלג', async () => {
    locked = true
    expect(await syncConferenceVoices('77')).toMatchObject({ skipped: 'locked' })
    expect(speech).not.toHaveBeenCalled()
  })
})
