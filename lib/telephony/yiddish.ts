// ─────────────────────────────────────────────────────────────────────────────
// יידיש במרכזייה הראשית: תרגום הנוסח העברי ליידיש, יצירת קול ביידיש, והשמעה בשיחה.
//
// • המנוע (תרגום + קול) רץ כשירות נפרד — services/yiddish. רק השרת פונה אליו,
//   עם YIDDISH_SERVICE_URL + YIDDISH_SERVICE_SECRET.
// • הקול נשמר באותו מקום של הקלטות הקו (documents/phone-voice/<hash>.wav), ולצדו
//   (app_settings phone_yiddish) נוסח היידיש והנוסח העברי שממנו נוצר. העברית לא נדרסת.
// • 🔴 טכנוליין מנגנת רק קובץ שבאחסון שלה (24.11: fileLink שתק). לכן הקול מועלה
//   לשלוחה (mainVoiceUpload), ובשיחה: קטע שיש לו יידיש וכבר הועלה לשלוחה ⇒
//   { fileName }; אחרת העברית כמו היום. אף פעם לא שקט.
// • היידיש מושמע תמיד, בלי קשר למתג "השמעה כקבצים" של ההקלטות בעברית.
// • משתנים ({digits}, שמות, סכומים) נשארים כמו היום: רק הקטעים הקבועים מוחלפים.
// ─────────────────────────────────────────────────────────────────────────────
import { createHash } from 'node:crypto'
import { getServiceClient } from '@/lib/apiAuth'
import { getMainMenuMessages, MAIN_MENU_MESSAGE_META } from '@/lib/mainMenuPhone'
import { getHolidayMessages, HOLIDAY_MESSAGE_META } from '@/lib/holidayPhoneMessages'
import { getMaternityMessages, MATERNITY_MESSAGE_META } from '@/lib/maternityPhoneMessages'
import { MAX_UPLOAD_BYTES } from './tree'
import { knownExtensions, syncMainVoiceUpload, uploadedAll } from './mainVoiceUpload'
import { phoneWavError } from './wav'
import { YIDDISH_KEY, parseYiddishStore, type YiddishEntry, type YiddishPart, type YiddishStore } from './yiddishStore'
import type { TlFile, TlResponse, TlResult } from './types'

export const MAX_YIDDISH_TEXT = 1000
const BUCKET = 'documents'
const DIR = 'phone-voice'

export class YiddishFailure extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

// ── מקורות הנוסחים ──
export const YIDDISH_SOURCES = ['menu', 'holiday', 'maternity'] as const
export type YiddishSource = (typeof YIDDISH_SOURCES)[number]
export const isYiddishSource = (s: unknown): s is YiddishSource => YIDDISH_SOURCES.includes(s as YiddishSource)

const SOURCES: Record<YiddishSource, { get: () => Promise<Record<string, { text: string }>>; keys: () => string[] }> = {
  menu: { get: getMainMenuMessages, keys: () => MAIN_MENU_MESSAGE_META.map((m) => m.key) },
  holiday: { get: getHolidayMessages, keys: () => HOLIDAY_MESSAGE_META.map((m) => m.key) },
  maternity: { get: getMaternityMessages, keys: () => MATERNITY_MESSAGE_META.map((m) => m.key) },
}

export const entryKey = (source: YiddishSource, key: string) => `${source}:${key}`

/** הנוסח העברי השמור כרגע (כמו שהשיחה שולחת אותו). */
export async function hebrewOf(source: YiddishSource, key: string): Promise<string> {
  if (!SOURCES[source].keys().includes(key)) throw new YiddishFailure('נוסח לא מוכר')
  const msgs = await SOURCES[source].get()
  return String(msgs[key]?.text ?? '')
}

// ── קטעים ומשתנים ──
const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** תבנית ⇒ המשתנים לפי הסדר, והקטעים הקבועים ביניהם (מנורמלים כמו fill). */
export function splitTemplate(template: string): { vars: string[]; parts: string[] } {
  const pieces = String(template ?? '').split(/\{(\w+)\}/)
  const vars: string[] = []
  const parts: string[] = []
  pieces.forEach((p, i) => (i % 2 ? vars.push(p) : parts.push(norm(p))))
  return { vars, parts }
}

/** מצמיד כל קטע עברי לקטע היידיש שבמקומו. דורש את אותם משתנים באותו סדר. */
export function alignParts(hebrew: string, yiddish: string): { he: string; yi: string }[] {
  const h = splitTemplate(hebrew)
  const y = splitTemplate(yiddish)
  if (h.vars.join('|') !== y.vars.join('|')) {
    const want = h.vars.map((v) => `{${v}}`).join(' ') || 'בלי משתנים'
    throw new YiddishFailure(`נוסח היידיש חייב להכיל את אותם משתנים באותו סדר: ${want}`)
  }
  const pairs: { he: string; yi: string }[] = []
  h.parts.forEach((he, i) => {
    const yi = y.parts[i]
    if (he && !yi) throw new YiddishFailure('חסר נוסח ביידיש באחד הקטעים שבין המשתנים')
    if (!he && yi) throw new YiddishFailure('יש ביידיש טקסט במקום שבעברית אין — הזיזו אותו לצד המשתנה')
    if (he) pairs.push({ he, yi })
  })
  if (!pairs.length) throw new YiddishFailure('אין בנוסח טקסט קבוע לתרגום')
  return pairs
}

export const yiddishHash = (yi: string) => createHash('sha1').update(`yiddish|${yi}`).digest('hex').slice(0, 16)

// ── השירות ──
// כתובת וסוד: ממשתני הסביבה, ואם אין — מההגדרה הסודית במסד (נשמרת במסך טכנוליין).
// ⚠️ המפתח מכיל "secret", ולכן is_secret_setting מסתיר אותו מקריאת צוות (RLS).
export const CONFIG_KEY = 'yiddish_service_secret'
export type ServiceConfig = { url: string; secret: string; from: 'env' | 'settings' }
let configCache: { at: number; cfg: ServiceConfig | null } | null = null

export async function serviceConfig(): Promise<ServiceConfig | null> {
  const envUrl = (process.env.YIDDISH_SERVICE_URL || '').replace(/\/$/, '')
  const envSecret = process.env.YIDDISH_SERVICE_SECRET || ''
  if (envUrl && envSecret) return { url: envUrl, secret: envSecret, from: 'env' }
  if (configCache && Date.now() - configCache.at < 60_000) return configCache.cfg
  let cfg: ServiceConfig | null = null
  try {
    const db = getServiceClient()
    const { data } = db ? await db.from('app_settings').select('value').eq('key', CONFIG_KEY).maybeSingle() : { data: null }
    const v = data?.value ? JSON.parse(String(data.value)) as { url?: unknown; secret?: unknown } : null
    if (typeof v?.url === 'string' && typeof v?.secret === 'string' && v.url && v.secret) {
      cfg = { url: v.url.replace(/\/$/, ''), secret: v.secret, from: 'settings' }
    }
  } catch { cfg = null }
  configCache = { at: Date.now(), cfg }
  return cfg
}

async function rawCall(cfg: { url: string; secret: string }, path: string, text: string, timeoutMs: number) {
  return fetch(`${cfg.url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-yiddish-secret': cfg.secret },
    body: JSON.stringify({ text }),
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  }).catch(() => null)
}

/** שומר כתובת וסוד אחרי בדיקה חיה מול השירות (סוד שגוי ⇒ לא נשמר). */
export async function saveServiceConfig(urlRaw: string, secretRaw: string): Promise<void> {
  const url = String(urlRaw ?? '').trim().replace(/\/$/, '')
  const secret = String(secretRaw ?? '').trim()
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(url)) throw new YiddishFailure('כתובת לא תקינה — צריך https://… בלי נתיב')
  if (secret.length < 24) throw new YiddishFailure('הסוד קצר מדי (לפחות 24 תווים)')
  const res = await rawCall({ url, secret }, '/translate', 'שלום', 30_000)
  if (!res) throw new YiddishFailure('השירות לא ענה בכתובת הזו', 502)
  if (res.status === 403) throw new YiddishFailure('הסוד לא תואם לשירות', 400)
  if (res.status === 404) throw new YiddishFailure('בכתובת הזו אין שירות יידיש', 400)
  const db = getServiceClient()
  if (!db) throw new YiddishFailure('אין חיבור למסד', 500)
  const { error } = await db.from('app_settings').upsert(
    { key: CONFIG_KEY, value: JSON.stringify({ url, secret }), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new YiddishFailure('שגיאה בשמירה', 500)
  configCache = null
}

async function callService(path: '/translate' | '/speak', text: string, timeoutMs: number): Promise<Response> {
  const cfg = await serviceConfig()
  if (!cfg) throw new YiddishFailure('שירות היידיש עוד לא מחובר — חברו אותו בתחתית רשימת הנוסחים', 503)
  const res = await rawCall(cfg, path, text, timeoutMs)
  if (!res) throw new YiddishFailure('שירות היידיש לא ענה — נא לנסות שוב בעוד רגע', 502)
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null
    throw new YiddishFailure(j?.error || `שירות היידיש החזיר שגיאה ${res.status}`, res.status >= 500 ? 502 : res.status)
  }
  return res
}

// משתנה נשלח לתרגום במרכאות (המנוע לא מתרגם מה שבמרכאות), והמרכאות מוסרות אחר כך.
const protectVars = (t: string) => t.replace(/\{\w+\}/g, (m) => `"${m}"`)
const releaseVars = (t: string) => t.replace(/["“”״]\s*(\{\w+\})\s*["“”״]/g, '$1')

/** מתרגם את הנוסח העברי השמור ליידיש. לא שומר ולא משנה את הקו. */
export async function translateMessage(source: YiddishSource, key: string): Promise<string> {
  const hebrew = await hebrewOf(source, key)
  if (!norm(hebrew)) throw new YiddishFailure('הנוסח בעברית ריק')
  if (hebrew.length > MAX_YIDDISH_TEXT) throw new YiddishFailure(`הנוסח ארוך מ-${MAX_YIDDISH_TEXT} תווים`)
  const res = await callService('/translate', protectVars(hebrew), 60_000)
  const j = (await res.json().catch(() => null)) as { yiddish?: string } | null
  const yiddish = releaseVars(String(j?.yiddish ?? '')).trim()
  if (!yiddish) throw new YiddishFailure('התרגום לא הצליח — נא לנסות שוב', 502)
  return yiddish
}

// ── שמירה ──
async function readStore(): Promise<YiddishStore> {
  const db = getServiceClient()
  if (!db) throw new YiddishFailure('אין חיבור למסד', 500)
  const { data, error } = await db.from('app_settings').select('value').eq('key', YIDDISH_KEY).maybeSingle()
  if (error) throw new YiddishFailure('שגיאה בקריאת היידיש מהמסד', 500)
  return parseYiddishStore(data?.value)
}

async function writeStore(store: YiddishStore) {
  const db = getServiceClient()
  if (!db) throw new YiddishFailure('אין חיבור למסד', 500)
  const { error } = await db.from('app_settings').upsert(
    { key: YIDDISH_KEY, value: JSON.stringify(store), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new YiddishFailure('שגיאה בשמירה', 500)
  mapCache = null
}

export type YiddishView = { yiddish: string; at: string; stale: boolean }

/** מה שנשמר לכל נוסח במקור. stale = העברית השתנתה מאז, והקו מקריא עברית. */
export async function listYiddish(source: YiddishSource): Promise<Record<string, YiddishView>> {
  const [store, msgs] = await Promise.all([readStore(), SOURCES[source].get()])
  const out: Record<string, YiddishView> = {}
  for (const key of SOURCES[source].keys()) {
    const e = store[entryKey(source, key)]
    if (e) out[key] = { yiddish: e.yiddish, at: e.at, stale: e.hebrew !== String(msgs[key]?.text ?? '') }
  }
  return out
}

export type VoiceOutcome = { entry: YiddishView; created: number; uploading: number }

/**
 * יוצר את הקול ביידיש לנוסח, שומר אותו, ומתחיל להעלות לשלוחות. עד שזה מסתיים בהצלחה
 * הקו ממשיך עם הנוסח הקודם. קטע שכבר יש לו קובץ זהה לא נוצר שוב.
 */
export async function voiceMessage(source: YiddishSource, key: string, yiddishRaw: string): Promise<VoiceOutcome> {
  const yiddish = String(yiddishRaw ?? '').trim()
  if (!yiddish) throw new YiddishFailure('נוסח היידיש ריק')
  if (yiddish.length > MAX_YIDDISH_TEXT) throw new YiddishFailure(`נוסח היידיש ארוך מ-${MAX_YIDDISH_TEXT} תווים`)
  if (/[a-z]/i.test(yiddish.replace(/\{\w+\}/g, ''))) throw new YiddishFailure('הקול קורא רק אותיות עבריות — נא לכתוב גם מילים באנגלית באותיות עבריות')
  const hebrew = await hebrewOf(source, key)
  const pairs = alignParts(hebrew, yiddish)
  const db = getServiceClient()
  if (!db) throw new YiddishFailure('אין חיבור למסד', 500)

  const parts: YiddishPart[] = []
  let created = 0
  for (const { he, yi } of pairs) {
    const hash = yiddishHash(yi)
    const path = `${DIR}/${hash}.wav`
    const { data: exists } = await db.storage.from(BUCKET).exists(path)
    if (!exists) {
      const res = await callService('/speak', yi, 10 * 60_000)
      const wav = new Uint8Array(await res.arrayBuffer())
      const bad = phoneWavError(wav)
      if (bad) throw new YiddishFailure(bad, 502)
      if (wav.byteLength > MAX_UPLOAD_BYTES) throw new YiddishFailure('הקטע ארוך מדי להעלאה למרכזייה (מעל 2MB) — נא לקצר', 400)
      const up = await db.storage.from(BUCKET).upload(path, Buffer.from(wav), { contentType: 'audio/wav', upsert: true })
      if (up.error) throw new YiddishFailure(`שמירת הקול נכשלה: ${up.error.message}`, 500)
      created++
    }
    parts.push({ he, yi, hash })
  }

  const store = await readStore()
  const entry: YiddishEntry = { hebrew, yiddish, parts, at: new Date().toISOString() }
  store[entryKey(source, key)] = entry
  await writeStore(store)

  // העלאה לשלוחות שהשיחות מגיעות מהן (ברקע). שלוחה חדשה מקבלת את הקבצים בשיחה הראשונה (kick).
  const exts = await knownExtensions().catch(() => [] as string[])
  void (async () => { for (const ext of exts) await syncMainVoiceUpload(ext).catch(() => null) })()

  return { entry: { yiddish, at: entry.at, stale: false }, created, uploading: exts.length }
}

/** "חזרה לעברית": מוחק את היידיש של הנוסח. הקבצים נשארים באחסון, אך לא מושמעים. */
export async function revertMessage(source: YiddishSource, key: string): Promise<void> {
  if (!SOURCES[source].keys().includes(key)) throw new YiddishFailure('נוסח לא מוכר')
  const store = await readStore()
  if (!store[entryKey(source, key)]) return
  delete store[entryKey(source, key)]
  await writeStore(store)
}

/** הקטעים לשמיעה במסך (לפי הסדר). */
export async function listenParts(source: YiddishSource, key: string): Promise<Uint8Array[]> {
  if (!SOURCES[source].keys().includes(key)) throw new YiddishFailure('נוסח לא מוכר')
  const e = (await readStore())[entryKey(source, key)]
  if (!e) throw new YiddishFailure('אין עדיין קול ביידיש לנוסח הזה', 404)
  const db = getServiceClient()
  if (!db) throw new YiddishFailure('אין חיבור למסד', 500)
  const out: Uint8Array[] = []
  for (const p of e.parts) {
    const { data } = await db.storage.from(BUCKET).download(`${DIR}/${p.hash}.wav`)
    if (!data) throw new YiddishFailure('קובץ הקול חסר באחסון — נא ליצור את הקול מחדש', 404)
    out.push(new Uint8Array(await data.arrayBuffer()))
  }
  return out
}

// ── בשיחה ──
let mapCache: { at: number; map: Map<string, string> } | null = null
const TTL = 60_000

/** קטע עברי ⇒ hash ביידיש, רק לנוסחים שהעברית שלהם לא השתנתה מאז שנוצר הקול. */
export function buildYiddishMap(store: YiddishStore, current: Record<string, string>): Map<string, string> {
  const map = new Map<string, string>()
  for (const [k, e] of Object.entries(store)) {
    if (current[k] === undefined || current[k] !== e.hebrew) continue
    for (const p of e.parts) map.set(norm(p.he), p.hash)
  }
  return map
}

async function yiddishMap(): Promise<Map<string, string>> {
  if (mapCache && Date.now() - mapCache.at < TTL) return mapCache.map
  let map = new Map<string, string>()
  try {
    const store = await readStore()
    if (Object.keys(store).length) {
      const current: Record<string, string> = {}
      for (const source of YIDDISH_SOURCES) {
        const msgs = await SOURCES[source].get()
        for (const key of SOURCES[source].keys()) current[entryKey(source, key)] = String(msgs[key]?.text ?? '')
      }
      map = buildYiddishMap(store, current)
    }
  } catch { map = new Map() }
  mapCache = { at: Date.now(), map }
  return map
}

/** מחליף בתשובה קטעים עבריים שיש להם קול ביידיש שכבר בשלוחה. בלי זה — הכל כמו היום. */
export function swapYiddish(result: TlResult, map: Map<string, string>, uploaded: Set<string>): TlResult {
  const swap = (f: TlFile): TlFile => {
    if (!('text' in f) || f.voice) return f
    const h = map.get(norm(f.text))
    return h && uploaded.has(h) ? { fileName: h } : f
  }
  const one = (r: TlResponse): TlResponse => ('files' in r && r.files ? { ...r, files: r.files.map(swap) } as TlResponse : r)
  return Array.isArray(result) ? result.map(one) : one(result)
}

/** לשכבת הקול (applyVoice). כל כשל ⇒ התשובה כמות שהיא. */
export async function applyYiddish(result: TlResult, ext: string | undefined): Promise<TlResult> {
  if (!ext) return result
  try {
    const map = await yiddishMap()
    if (!map.size) return result
    const uploaded = await uploadedAll(ext)
    if (!uploaded.size) return result
    return swapYiddish(result, map, uploaded)
  } catch (e) {
    console.warn('[telephony:yiddish] נפילה לעברית:', e instanceof Error ? e.message : e)
    return result
  }
}

/** לבדיקות בלבד. */
export function resetYiddishCache() { mapCache = null; configCache = null }
