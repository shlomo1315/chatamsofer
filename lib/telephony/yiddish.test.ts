import { describe, it, expect, vi, beforeEach } from 'vitest'

// app_settings ו-Storage בזיכרון.
const settings = new Map<string, string>()
const storage = new Map<string, Uint8Array>()
const uploads: { ext: string; name: string }[] = []

vi.mock('@/lib/apiAuth', () => ({
  getServiceClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_c: string, key: string) => ({ maybeSingle: async () => ({ data: settings.has(key) ? { value: settings.get(key) } : null, error: null }) }),
        in: async (_c: string, keys: string[]) => ({ data: keys.filter((k) => settings.has(k)).map((k) => ({ key: k, value: settings.get(k) })) }),
      }),
      upsert: async (row: { key: string; value: string }) => { settings.set(row.key, row.value); return { error: null } },
    }),
    storage: {
      from: () => ({
        exists: async (p: string) => ({ data: storage.has(p) }),
        upload: async (p: string, b: Buffer) => { storage.set(p, new Uint8Array(b)); return { error: null } },
        download: async (p: string) => ({ data: storage.has(p) ? new Blob([storage.get(p)! as BlobPart]) : null }),
      }),
    },
  }),
}))
vi.mock('@/lib/backupLock', () => ({ acquireSettingsLock: async () => true, releaseSettingsLock: async () => {} }))
vi.mock('./tree', () => ({
  MAX_UPLOAD_BYTES: 2 * 1024 * 1024,
  uploadRecording: async (_s: string, ext: string, name: string) => { uploads.push({ ext, name }); return { ok: true } },
}))
const menuText: Record<string, string> = vi.hoisted(() => ({ welcome: 'ברוכים הבאים להיכל החתם סופר', menu: 'לחגים הקישו 1, ליולדות הקישו 2, להודעות הקישו 9', notice: 'הקוד שלכם {digits} תודה' }))
vi.mock('@/lib/mainMenuPhone', () => ({
  getMainMenuMessages: async () => Object.fromEntries(Object.entries(menuText).map(([k, text]) => [k, { text }])),
  MAIN_MENU_MESSAGE_META: Object.keys(menuText).map((key) => ({ key })),
}))
vi.mock('@/lib/holidayPhoneMessages', () => ({ getHolidayMessages: async () => ({}), HOLIDAY_MESSAGE_META: [] }))
vi.mock('@/lib/maternityPhoneMessages', () => ({ getMaternityMessages: async () => ({}), MATERNITY_MESSAGE_META: [] }))
vi.mock('@/lib/elevenTts', () => ({ generateSpeech: vi.fn(), getElevenConfig: async () => null, listVoices: vi.fn(), saveElevenConfig: async () => true }))

import { alignParts, splitTemplate, translateMessage, voiceMessage, revertMessage, resetYiddishCache, yiddishHash, YiddishFailure, saveServiceConfig, serviceConfig } from './yiddish'
import { applyVoice } from './voiceFiles'
import { syncMainVoiceUpload, resetUploadCache } from './mainVoiceUpload'
import { buildWav, joinPhoneWavs, parseWav, phoneWavError } from './wav'
import type { TlFile } from './types'

const wav = (rate = 8000, seconds = 0.5) => {
  const w = buildWav(new Uint8Array(Math.round(rate * seconds) * 2).fill(7), rate)
  new DataView(w.buffer).setUint32(24, rate, true)
  return w
}
const sent: { path: string; text: string; secret: string | null }[] = []
let speakWav: Uint8Array = wav()
const service = (async (url: string, init: RequestInit) => {
  const path = new URL(url).pathname
  const text = JSON.parse(String(init.body)).text as string
  sent.push({ path, text, secret: new Headers(init.headers).get('x-yiddish-secret') })
  if (path === '/translate') return Response.json({ yiddish: text.replace('הקוד שלכם', 'אייער קאד').replace('תודה', 'א דאנק') })
  return new Response(speakWav as BodyInit, { headers: { 'content-type': 'audio/wav' } })
}) as unknown as typeof fetch

const call = async (files: TlFile[], ext = '501') =>
  ((await applyVoice({ type: 'simpleMessage', files }, { ext, phone: '0500000000' })) as { files: TlFile[] }).files

beforeEach(() => {
  settings.clear(); storage.clear(); uploads.length = 0; sent.length = 0; speakWav = wav()
  resetYiddishCache(); resetUploadCache()
  // השלוחה 501 כבר קיבלה בעבר קבצים (השיחות מגיעות ממנה); מצב ההקלטות בעברית: כבוי.
  settings.set('phone_main_voice_uploaded', JSON.stringify({ '501': [] }))
  process.env.YIDDISH_SERVICE_URL = 'http://yiddish.internal:8080'
  process.env.YIDDISH_SERVICE_SECRET = 's'.repeat(32)
  vi.stubGlobal('fetch', service)
})

describe('קטעים ומשתנים', () => {
  it('מפצל תבנית לפי משתנים ומנרמל רווחים כמו fill', () => {
    expect(splitTemplate('הקוד  שלכם {digits} תודה')).toEqual({ vars: ['digits'], parts: ['הקוד שלכם', 'תודה'] })
  })
  it('מצמיד קטע לקטע', () => {
    expect(alignParts('הקוד שלכם {digits} תודה', 'אייער קאד {digits} א דאנק')).toEqual([
      { he: 'הקוד שלכם', yi: 'אייער קאד' }, { he: 'תודה', yi: 'א דאנק' }])
  })
  it('משתנה חסר ביידיש: שגיאה ברורה', () => {
    expect(() => alignParts('הקוד שלכם {digits} תודה', 'אייער קאד א דאנק')).toThrow(/אותם משתנים/)
  })
})

describe('WAV', () => {
  it('מקבל 8kHz 16bit מונו ודוחה פורמט אחר או ריק', () => {
    expect(phoneWavError(wav())).toBeNull()
    expect(phoneWavError(wav(16000))).toMatch(/פורמט/)
    expect(phoneWavError(new Uint8Array(10))).toMatch(/אינו WAV/)
    expect(phoneWavError(wav(8000, 0.01))).toMatch(/ריק/)
  })
  it('חיבור קטעים לשמיעה: שקט ביניהם', () => {
    const j = parseWav(joinPhoneWavs([wav(), wav()]))!
    expect(j.data.length).toBe(8000 + 6400 + 8000)
  })
})

describe('תרגום', () => {
  it('משתנה נשלח במרכאות וחוזר בלי מרכאות; הסוד נשלח', async () => {
    expect(await translateMessage('menu', 'notice')).toBe('אייער קאד {digits} א דאנק')
    expect(sent[0]).toEqual({ path: '/translate', text: 'הקוד שלכם "{digits}" תודה', secret: 's'.repeat(32) })
  })
  it('בלי הגדרת שירות: הודעה בעברית', async () => {
    delete process.env.YIDDISH_SERVICE_URL
    await expect(translateMessage('menu', 'welcome')).rejects.toThrow(/לא מחובר/)
  })
  it('חיבור מהמסך: נבדק מול השירות, נשמר, ומשמש לתרגום', async () => {
    delete process.env.YIDDISH_SERVICE_URL; delete process.env.YIDDISH_SERVICE_SECRET
    await expect(saveServiceConfig('http://x.y', 's'.repeat(32))).rejects.toThrow(/https/)
    await expect(saveServiceConfig('https://yi.example.app', 'short')).rejects.toThrow(/קצר/)
    await saveServiceConfig('https://yi.example.app/', 'k'.repeat(32))
    expect(JSON.parse(settings.get('yiddish_service_secret')!)).toEqual({ url: 'https://yi.example.app', secret: 'k'.repeat(32) })
    expect(await serviceConfig()).toEqual({ url: 'https://yi.example.app', secret: 'k'.repeat(32), from: 'settings' })
    await translateMessage('menu', 'welcome')
    expect(sent.at(-1)?.secret).toBe('k'.repeat(32))
  })
  it('סוד שגוי: לא נשמר', async () => {
    vi.stubGlobal('fetch', (async () => new Response('{}', { status: 403 })) as unknown as typeof fetch)
    await expect(saveServiceConfig('https://yi.example.app', 'k'.repeat(32))).rejects.toThrow(/לא תואם/)
    expect(settings.has('yiddish_service_secret')).toBe(false)
  })
  it('נוסח לא מוכר נדחה', async () => {
    await expect(translateMessage('menu', 'nope')).rejects.toBeInstanceOf(YiddishFailure)
  })
})

describe('יצירת הקול והשמעה בשיחה', () => {
  it('לפני העלאה לשלוחה: עברית. אחרי: הקובץ ביידיש, גם כשהמתג כבוי; המשתנה נשאר', async () => {
    const out = await voiceMessage('menu', 'notice', 'אייער קאד {digits} א דאנק')
    expect(out.created).toBe(2)
    const h1 = yiddishHash('אייער קאד'), h2 = yiddishHash('א דאנק')
    expect(storage.has(`phone-voice/${h1}.wav`)).toBe(true)
    expect(JSON.parse(settings.get('phone_yiddish')!)['menu:notice'].hebrew).toBe(menuText.notice)

    const files: TlFile[] = [{ text: 'הקוד שלכם' }, { digits: '1234' }, { text: 'תודה' }]
    await syncMainVoiceUpload('501') // מה שה-kick עושה ברקע
    resetUploadCache()
    expect(uploads.map((u) => u.name)).toEqual(expect.arrayContaining([h1, h2]))
    expect(await call(files)).toEqual([{ fileName: h1 }, { digits: '1234' }, { fileName: h2 }])
    // שלוחה שלא קיבלה את הקבצים: עברית, אף פעם לא שקט.
    expect(await call(files, '777')).toEqual(files)
  })

  it('יצירה חוזרת של אותו נוסח לא פונה שוב לשירות', async () => {
    await voiceMessage('menu', 'welcome', 'ברוכים הבאים אין היכל החתם סופר')
    const n = sent.length
    await voiceMessage('menu', 'welcome', 'ברוכים הבאים אין היכל החתם סופר')
    expect(sent.length).toBe(n)
  })

  it('העברית השתנתה מאז: הקו חוזר לעברית', async () => {
    await voiceMessage('menu', 'welcome', 'ברוכים הבאים אין היכל החתם סופר')
    await syncMainVoiceUpload('501'); resetUploadCache()
    expect(await call([{ text: menuText.welcome }])).toEqual([{ fileName: yiddishHash('ברוכים הבאים אין היכל החתם סופר') }])
    const old = menuText.welcome
    menuText.welcome = 'ברוכים הבאים'
    resetYiddishCache()
    expect(await call([{ text: old }])).toEqual([{ text: old }])
    menuText.welcome = old
  })

  it('חזרה לעברית', async () => {
    await voiceMessage('menu', 'welcome', 'ברוכים הבאים אין היכל החתם סופר')
    await syncMainVoiceUpload('501'); resetUploadCache()
    await revertMessage('menu', 'welcome')
    expect(await call([{ text: menuText.welcome }])).toEqual([{ text: menuText.welcome }])
  })

  it('קול לא תקין מהשירות: שגיאה, ושום דבר לא נשמר', async () => {
    speakWav = wav(22050)
    await expect(voiceMessage('menu', 'welcome', 'ברוכים הבאים')).rejects.toThrow(/פורמט/)
    expect(settings.has('phone_yiddish')).toBe(false)
    expect(storage.size).toBe(0)
  })

  it('אותיות לועזיות ואורך מעל 1000 נדחים לפני פנייה לשירות', async () => {
    await expect(voiceMessage('menu', 'welcome', 'hello')).rejects.toThrow(/אותיות עבריות/)
    await expect(voiceMessage('menu', 'welcome', 'א'.repeat(1001))).rejects.toThrow(/1000/)
    expect(sent.length).toBe(0)
  })
})
