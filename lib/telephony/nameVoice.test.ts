import { describe, it, expect, vi, beforeEach } from 'vitest'

// אחסון ו-ElevenLabs מדומים: קבצים בזיכרון, ומונה יצירות.
const stored = new Set<string>()
const gen = vi.fn(async () => ({ ok: true, audio: new ArrayBuffer(4) }))
const list = vi.fn(async () => ({ ok: true, voices: [] }))
const storage = {
  exists: vi.fn(async (p: string) => ({ data: stored.has(p), error: null })),
  upload: vi.fn(async (p: string) => { stored.add(p); return { error: null } }),
}
vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    storage: { from: () => storage },
  }),
}))
vi.mock('@/lib/elevenTts', () => ({
  generateSpeech: (...a: unknown[]) => gen(...(a as [])),
  getElevenConfig: async () => ({ voiceId: 'v1', apiKey: 'k', modelId: 'm' }),
  listVoices: (...a: unknown[]) => list(...(a as [])),
  saveElevenConfig: async () => true,
}))

import { applyVoice, nameFile, resetNameVoiceState, voiceHash } from './voiceFiles'
import { fill } from './modules'
import type { TlFile } from './types'

const turn = () => applyVoice({ type: 'simpleMessage', files: fill('שלום וברכה בשם {name}', { name: nameFile('כהן משה') }) })
const files = async () => ((await turn()) as { files: TlFile[] }).files
const flush = () => new Promise((r) => setTimeout(r, 0))

// 🔴 24.11: מרגע שהקישורים לקבצים נכנסו המתקשרים לא שמעו כלום. בלי המתג — רק טקסט.
describe('השמעה מקבצים כבויה כברירת מחדל', () => {
  beforeEach(() => { stored.clear(); gen.mockClear(); resetNameVoiceState(); delete process.env.PHONE_VOICE_FILES })

  it('שיחה בלי המתג: טקסט בלבד, בלי קישור, בלי סימון שם ובלי יצירה', async () => {
    stored.add(`phone-voice/${voiceHash('v1', 'כהן משה')}.wav`)
    expect(await files()).toEqual([{ text: 'שלום וברכה בשם' }, { text: 'כהן משה' }])
    await flush()
    expect(gen).not.toHaveBeenCalled()
  })
})

describe('הקלטת שם המתקשר', () => {
  beforeEach(() => { stored.clear(); gen.mockClear(); resetNameVoiceState(); process.env.PHONE_VOICE_FILES = '1' })

  it('השם קטע נפרד מהפתיח הקבוע', () => {
    expect(fill('שלום וברכה בשם {name}', { name: nameFile('כהן משה') }).map((f) => 'text' in f && f.text))
      .toEqual(['שלום וברכה בשם', 'כהן משה'])
  })

  // 🔴 3.12: כל שם מתקשר חדש נוצר ב-ElevenLabs ושרף מכסה. בשיחה אסורה כל יצירה.
  it('שם בלי הקלטה: נשלח כטקסט בלי סימון, ובשום שיחה אין פנייה ל-ElevenLabs', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    for (const name of ['כהן משה', 'דינר אהרן', 'בלוי נחמן משה צבי', 'כהן משה']) {
      const out = await applyVoice({ type: 'simpleMessage', files: fill('שלום וברכה בשם {name}', { name: nameFile(name) }) })
      expect((out as { files: TlFile[] }).files[1]).toEqual({ text: name })
    }
    await flush()
    expect(gen).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
    expect(storage.upload).not.toHaveBeenCalled()
    expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('elevenlabs'))).toBe(false)
    fetchSpy.mockRestore()
  })

  it('הקלטה שכבר באחסון מושמעת כקישור, בלי יצירה', async () => {
    const h = voiceHash('v1', 'כהן משה')
    stored.add(`phone-voice/${h}.wav`)
    expect((await files())[1]).toEqual({ fileLink: expect.stringContaining(`/api/telephony/voice/${h}.wav`), fileName: `${h}.wav` })
    await flush()
    expect(gen).not.toHaveBeenCalled()
  })
})
