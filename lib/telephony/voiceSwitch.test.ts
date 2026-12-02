import { describe, it, expect, vi, beforeEach } from 'vitest'

// app_settings בזיכרון.
const settings = new Map<string, string>()
vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: () => ({
      select: () => ({ eq: (_c: string, key: string) => ({ maybeSingle: async () => ({ data: settings.has(key) ? { value: settings.get(key) } : null }) }) }),
      upsert: async (row: { key: string; value: string }) => { settings.set(row.key, row.value); return { error: null } },
    }),
    storage: { from: () => ({ exists: async () => ({ data: false }) }) },
  }),
}))
vi.mock('@/lib/elevenTts', () => ({
  generateSpeech: vi.fn(),
  getElevenConfig: async () => ({ voiceId: 'v1', apiKey: 'k', modelId: 'm' }),
  listVoices: vi.fn(),
  saveElevenConfig: async () => true,
}))

import { applyVoice, getVoiceSwitch, resetNameVoiceState, setVoiceSwitch, voiceHash } from './voiceFiles'
import type { TlFile } from './types'

const reply = (type: string | null, status = 200) =>
  (async () => new Response('x', { status, headers: type ? { 'content-type': type } : {} })) as unknown as typeof fetch

const say = async () => ((await applyVoice({ type: 'simpleMessage', files: [{ text: 'ברוכים הבאים' }] })) as { files: TlFile[] }).files[0]
const putIndex = (hashes: Record<string, string>) => settings.set('phone_voice_index', JSON.stringify({ voiceId: 'v1', hashes }))

describe('מתג ההשמעה בקולי', () => {
  beforeEach(() => { settings.clear(); resetNameVoiceState(); delete process.env.PHONE_VOICE_FILES })

  it('אינדקס ריק: לא נדלק, וההשמעה נשארת טקסט', async () => {
    const r = await setVoiceSwitch(true, reply('audio/wav'))
    expect(r.ok).toBe(false)
    expect(settings.get('phone_voice_files')).toBeUndefined()
    expect(await say()).toEqual({ text: 'ברוכים הבאים' })
  })

  it('קובץ לדוגמה שלא נטען (404): לא נדלק', async () => {
    putIndex({ [voiceHash('v1', 'ברוכים הבאים')]: 'ברוכים הבאים' })
    const r = await setVoiceSwitch(true, reply('audio/wav', 404))
    expect(r.ok).toBe(false)
    expect(r.error).toContain('404')
    expect(settings.get('phone_voice_files')).toBeUndefined()
  })

  it('קובץ לדוגמה בלי סוג שמע: לא נדלק', async () => {
    putIndex({ [voiceHash('v1', 'ברוכים הבאים')]: 'ברוכים הבאים' })
    expect((await setVoiceSwitch(true, reply('text/html'))).ok).toBe(false)
    expect((await setVoiceSwitch(true, reply(null))).ok).toBe(false)
  })

  it('קובץ לדוגמה נטען כשמע: נדלק, והשיחה מקבלת קישור; כיבוי מחזיר לטקסט', async () => {
    const h = voiceHash('v1', 'ברוכים הבאים')
    putIndex({ [h]: 'ברוכים הבאים' })
    expect((await setVoiceSwitch(true, reply('audio/wav'))).ok).toBe(true)
    expect(settings.get('phone_voice_files')).toBe('1')
    expect(await say()).toEqual({ fileLink: expect.stringContaining(`/api/telephony/voice/${h}.wav`), fileName: `${h}.wav` })
    expect(await getVoiceSwitch()).toEqual({ env: false, setting: true, effective: true })

    expect((await setVoiceSwitch(false)).ok).toBe(true)
    expect(await say()).toEqual({ text: 'ברוכים הבאים' })
  })

  it('כשל בטעינת הקובץ (חריגה ברשת): לא נדלק', async () => {
    putIndex({ a: 'x' })
    const boom = (async () => { throw new Error('timeout') }) as unknown as typeof fetch
    const r = await setVoiceSwitch(true, boom)
    expect(r.ok).toBe(false)
    expect(settings.get('phone_voice_files')).toBeUndefined()
  })

  it('משתנה הסביבה ממשיך לעבוד בלי המתג', async () => {
    process.env.PHONE_VOICE_FILES = '1'
    expect(await getVoiceSwitch()).toEqual({ env: true, setting: false, effective: true })
  })
})
