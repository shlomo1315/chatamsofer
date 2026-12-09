import { describe, it, expect, vi, beforeEach } from 'vitest'

// 3.12: משפטי המוקדים והערים מוקלטים פעם אחת מראש, ובשיחה רק נשלח קובץ קיים או טקסט.
const stored = new Set<string>()
let index: { voiceId: string; hashes: Record<string, string> } | null = null
const gen = vi.fn(async () => ({ ok: true, audio: new ArrayBuffer(4) }))
const centers = [
  { id: '1', city: 'בית שמש', name: 'רמה ד', region: 'jerusalem', sort_order: 1 },
  { id: '2', city: 'בית שמש', name: 'רמה ב', region: 'jerusalem', sort_order: 1 },
  { id: '3', city: 'אשדוד', name: 'אשדוד', region: 'south', sort_order: 2 },
]
const storage = {
  exists: vi.fn(async (p: string) => ({ data: stored.has(p), error: null })),
  upload: vi.fn(async (p: string) => { stored.add(p); return { error: null } }),
}
vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: (t: string) => ({
      select: () => t === 'holiday_centers'
        ? Promise.resolve({ data: centers })
        : { eq: () => ({ maybeSingle: async () => ({ data: index ? { value: JSON.stringify(index) } : null }) }), like: async () => ({ data: [] }) },
    }),
    storage: { from: () => storage },
  }),
}))
vi.mock('@/lib/elevenTts', () => ({
  generateSpeech: (...a: unknown[]) => gen(...(a as [])),
  getElevenConfig: async () => ({ voiceId: 'v1', apiKey: 'k', modelId: 'm' }),
  listVoices: async () => ({ ok: true, voices: [] }),
  saveElevenConfig: async () => true,
}))

import { applyVoice, collectCenterSegments, resetNameVoiceState, voiceHash } from './voiceFiles'
import { fill } from './modules'
import type { TlFile } from './types'

const tpl = { center_confirm: { text: 'בחרתם במוקד {center}' }, center_success: { text: 'נרשמתם בהצלחה למוקד {center}' } }

describe('הקלטת משפטי מוקד ועיר', () => {
  beforeEach(() => { index = null; stored.clear(); gen.mockClear(); resetNameVoiceState(); process.env.PHONE_VOICE_FILES = '1' })

  it('נאספים משפט לכל מוקד, שם מוקרא ופריט לכל עיר ולכל מוקד בכל מיקום', async () => {
    const segs = await collectCenterSegments(tpl)
    expect(segs).toContain('בחרתם במוקד בית שמש · רמה ד')
    expect(segs).toContain('נרשמתם בהצלחה למוקד אשדוד')
    expect(segs).toContain('לבית שמש הקישו 1')
    expect(segs).toContain('לרמה ב הקישו 2')
  })

  it('מוקד עם הקלטה נשלח כקובץ, בלי יצירה', async () => {
    const text = 'בחרתם במוקד בית שמש · רמה ד'
    const h = voiceHash('v1', text)
    index = { voiceId: 'v1', hashes: { [h]: text } }
    const out = await applyVoice({ type: 'simpleMessage', files: fill(tpl.center_confirm.text, { center: 'בית שמש · רמה ד' }) })
    expect((out as { files: TlFile[] }).files).toEqual([{ fileLink: expect.stringContaining(`${h}.wav`), fileName: `${h}.wav` }])
    expect(gen).not.toHaveBeenCalled()
  })

  it('מוקד בלי הקלטה נשלח כטקסט ואין יצירת קול בשיחה', async () => {
    const out = await applyVoice({ type: 'simpleMessage', files: fill(tpl.center_confirm.text, { center: 'אשדוד' }) })
    await new Promise((r) => setTimeout(r, 0))
    expect((out as { files: TlFile[] }).files).toEqual([{ text: 'בחרתם במוקד אשדוד' }])
    expect(gen).not.toHaveBeenCalled()
    expect(storage.upload).not.toHaveBeenCalled()
  })
})
