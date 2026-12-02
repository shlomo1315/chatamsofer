import { describe, it, expect, vi, beforeEach } from 'vitest'

// מסד ואחסון בזיכרון: ההגדרה (app_settings) והקבצים (documents).
const perm = vi.fn()
const store = { setting: null as string | null, files: new Map<string, Uint8Array>(), failUpload: false }
vi.mock('@/lib/apiAuth', () => ({
  requirePermission: (...a: unknown[]) => perm(...a),
  forbidden: () => new Response(JSON.stringify({ error: 'אין הרשאה' }), { status: 403 }),
  getServiceClient: () => ({
    from: (t: string) => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: store.setting === null ? null : { value: store.setting }, error: null }) }),
        order: () => ({ limit: async () => ({ data: [], error: null }) }),
      }),
      upsert: async (row: { value: string }) => { if (t === 'app_settings') store.setting = row.value; return { error: null } },
    }),
    storage: {
      from: () => ({
        upload: async (path: string, body: Buffer) => {
          if (store.failUpload) return { error: { message: 'x' } }
          store.files.set(path, new Uint8Array(body)); return { error: null }
        },
        download: async (path: string) => {
          const f = store.files.get(path)
          return { data: f ? new Blob([f.slice().buffer]) : null, error: null }
        },
        remove: async (paths: string[]) => { for (const p of paths) store.files.delete(p); return { error: null } },
      }),
    },
  }),
}))

// אחרי העלאה מופעלת ברקע ההעלאה לטכנוליין (נבדקת ב-conferenceVoiceSync.test)
const sync = vi.fn(async () => ({}))
vi.mock('./conferenceVoiceSync', () => ({ syncConferenceVoices: () => sync() }))

import { PUT, DELETE } from '@/app/api/admin/matchmaker-grants/conference/voices/[id]/route'
import { GET as ADMIN_GET } from '@/app/api/admin/matchmaker-grants/conference/route'
import { GET as SERVE } from '@/app/api/telephony/matchmaker-voice/[name]/route'
import { checkWav, encodeWav } from './wav'
import { parseVoiceMap, voiceFiles } from './conferenceVoices'

const tone = (seconds = 1, rate = 8000) => encodeWav(new Float32Array(Math.floor(seconds * rate)).map((_, i) => Math.sin(i / 10) * 0.5), rate)
const put = (id: string, body: Uint8Array | string) =>
  PUT(new Request('http://x', { method: 'PUT', body: body as BodyInit }) as never, { params: Promise.resolve({ id }) })
const del = (id: string) => DELETE(new Request('http://x', { method: 'DELETE' }) as never, { params: Promise.resolve({ id }) })
const serve = (name: string) => SERVE(new Request('http://x'), { params: Promise.resolve({ name }) })

beforeEach(() => {
  perm.mockReset(); perm.mockResolvedValue({ userId: 'u' })
  store.setting = null; store.files.clear(); store.failUpload = false
})

describe('אימות WAV', () => {
  it('מקבל מונו 8000Hz 16 ביט, ודוחה פורמט אחר, קצר, גדול או לא WAV', () => {
    expect(checkWav(tone(2))).toEqual({ ok: true, seconds: 2 })
    expect(checkWav(tone(1, 16000)).ok).toBe(false)
    expect(checkWav(tone(0.05)).ok).toBe(false)
    expect(checkWav(new Uint8Array(100)).ok).toBe(false)
    expect(checkWav(new TextEncoder().encode('<html>'.repeat(20))).ok).toBe(false)
    expect(checkWav(new Uint8Array(6 * 1024 * 1024)).ok).toBe(false)
  })
})

describe('העלאה והחלפה של הקלטות', () => {
  it('העלאה: נשמרת ההקלטה, ההגדרה והקובץ מוגש, ו-GET מחזיר אותה', async () => {
    const res = await put('ask_name', tone())
    expect(res.status).toBe(200)
    const { file } = await res.json()
    expect(file).toMatch(/^ask_name-[a-f0-9]{12}\.wav$/)
    expect(JSON.parse(store.setting!)).toEqual({ ask_name: file })
    const served = await serve(file)
    expect(served.status).toBe(200)
    expect(served.headers.get('Content-Type')).toBe('audio/wav')
    expect((await ADMIN_GET()).status).toBe(200)
    expect((await (await ADMIN_GET()).json()).voices).toEqual({ ask_name: file })
  })

  it('החלפה: כתובת חדשה, הקובץ הישן נמחק, ושאר ההקלטות נשארות', async () => {
    const a = (await (await put('intro', tone())).json()).file
    expect(sync).toHaveBeenCalled()
    const b = (await (await put('ask_name', tone())).json()).file
    const c = (await (await put('intro', tone(2))).json()).file
    expect(c).not.toBe(a)
    expect(JSON.parse(store.setting!)).toEqual({ intro: c, ask_name: b })
    expect((await serve(a)).status).toBe(404)
    expect((await serve(c)).status).toBe(200)
  })

  it('מחיקה מחזירה לטקסט הזמני ומסירה את הקובץ', async () => {
    const f = (await (await put('thanks', tone())).json()).file
    expect((await del('thanks')).status).toBe(200)
    expect(JSON.parse(store.setting!)).toEqual({})
    expect((await serve(f)).status).toBe(404)
    expect(voiceFiles(parseVoiceMap(store.setting), 'thanks', 'תודה')).toEqual([{ text: 'תודה' }])
  })

  it('קלט לא תקין נדחה: הודעה לא מוכרת, קובץ שאינו WAV או בפורמט אחר, העלאה שנכשלה', async () => {
    expect((await put('nope', tone())).status).toBe(404)
    expect((await put('../x', tone())).status).toBe(404)
    expect((await put('intro', 'not a wav')).status).toBe(400)
    expect((await put('intro', tone(1, 44100))).status).toBe(400)
    store.failUpload = true
    expect((await put('intro', tone())).status).toBe(500)
    expect(store.setting).toBeNull()
  })
})

describe('הרשאות', () => {
  it('בלי הרשאה אין העלאה, החלפה, מחיקה או צפייה', async () => {
    perm.mockResolvedValue(null)
    expect((await put('intro', tone())).status).toBe(403)
    expect((await del('intro')).status).toBe(403)
    expect((await ADMIN_GET()).status).toBe(403)
    expect(store.files.size).toBe(0)
    expect(store.setting).toBeNull()
  })
  it('צפייה בלבד: צופה רואה, ואינו יכול להעלות או למחוק', async () => {
    perm.mockImplementation(async (_s: string, level: string) => (level === 'view' ? { userId: 'u' } : null))
    expect((await ADMIN_GET()).status).toBe(200)
    expect((await put('intro', tone())).status).toBe(403)
    expect((await del('intro')).status).toBe(403)
    expect(perm).toHaveBeenCalledWith('matchmaker_grants', 'edit')
  })
})

describe('הגשה ציבורית', () => {
  it('מוגשים רק שמות שנוצרו בשרת', async () => {
    store.files.set('matchmaker-voice/intro-aaaaaaaaaaaa.wav', tone())
    expect((await serve('intro-aaaaaaaaaaaa.wav')).status).toBe(200)
    for (const bad of ['../intro-aaaaaaaaaaaa.wav', 'intro.wav', 'intro-aaaa.wav', 'INTRO-aaaaaaaaaaaa.wav', 'intro-aaaaaaaaaaaa.mp3']) {
      expect((await serve(bad)).status).toBe(404)
    }
  })
})
