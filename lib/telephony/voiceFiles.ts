// הודעות קבועות של המרכזיה הראשית בקול המשובט של שלמה (ElevenLabs).
//
// כל קטע טקסט קבוע נוצר פעם אחת, נשמר ב-Storage ומושמע כקישור. בשיחה עצמה רק מחפשים
// באינדקס (בלי ElevenLabs): אין קובץ או שהחיפוש נכשל → נשארים עם הטקסט, כדי שתמיד
// יוחזר JSON תקין. החלקים המשתנים (ספרות, מספר) נשארים {digits}/{text} של טכנוליין.
import { createHash } from 'node:crypto'
import { getServiceClient } from '@/lib/apiAuth'
import { generateSpeech, getElevenConfig, listVoices, saveElevenConfig } from '@/lib/elevenTts'
import { getMainMenuMessages } from '@/lib/mainMenuPhone'
import { getHolidayMessages } from '@/lib/holidayPhoneMessages'
import { getMaternityMessages } from '@/lib/maternityPhoneMessages'
import { CENTER_ITEM_DEFAULT, CITY_ITEM_DEFAULT, citiesByNumber, fillItem } from '@/lib/holidayCityMenu'
import { centerLabel, type CenterRow } from '@/lib/holidayCenterPick'
import { assignedCenterVars, spokenCenterName } from '@/lib/holidayCenterSpeech'
import { fill } from './modules'
import { uploadedFor } from './mainVoiceUpload'
import { FIXED_PHRASES } from './fixedPhrases'
import { applyYiddish } from './yiddish'
import type { TlFile, TlResult } from './types'

const INDEX_KEY = 'phone_voice_index'
const BUCKET = 'documents'
const DIR = 'phone-voice'
const VOICE_NAME = /my\s*voice/i
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://chasamsofer.co.il').replace(/\/$/, '')
const FORMAT = 'pcm_8000'

type Index = { voiceId: string; hashes: Record<string, string> }

export const voiceHash = (voiceId: string, text: string) =>
  createHash('sha1').update(`${voiceId}|${text}`).digest('hex').slice(0, 16)

export const voicePath = (hash: string) => `${DIR}/${hash}.wav`

/** קטעי הטקסט הקבועים של תבנית — בלי המשתנים (הם נשארים {digits}/{text}). */
export function constantSegments(template: string): string[] {
  const vars: Record<string, TlFile> = {}
  for (const m of String(template ?? '').matchAll(/\{(\w+)\}/g)) vars[m[1]] = { digits: '0' }
  return fill(template, vars).flatMap((f) => ('text' in f ? [f.text] : []))
}

async function readIndex(): Promise<Index | null> {
  const db = getServiceClient()
  if (!db) return null
  const { data } = await db.from('app_settings').select('value').eq('key', INDEX_KEY).maybeSingle()
  if (!data?.value) return null
  try { return JSON.parse(data.value) as Index } catch { return null }
}

async function writeIndex(idx: Index) {
  const db = getServiceClient()
  if (!db) return
  await db.from('app_settings').upsert(
    { key: INDEX_KEY, value: JSON.stringify(idx), updated_at: new Date().toISOString() }, { onConflict: 'key' })
}

let cache: { at: number; idx: Index | null } | null = null
const TTL = 60_000

async function cachedIndex(): Promise<Index | null> {
  if (cache && Date.now() - cache.at < TTL) return cache.idx
  const idx = await readIndex()
  cache = { at: Date.now(), idx }
  return idx
}

const link = (h: string): TlFile => ({ fileLink: `${SITE}/api/telephony/voice/${h}.wav`, fileName: `${h}.wav` })

// ── שם המתקשר ──
// 🔴 3.12: כל שם מתקשר חדש נוצר ב-ElevenLabs ושרף מכסה בכל שיחה. מעכשיו בזמן שיחה
// אין שום יצירה: הקלטת שם שכבר קיימת באחסון מושמעת, ושם בלי הקלטה נשלח כטקסט.
// ⚠️ האחסון עצמו הוא האינדקס של השמות: syncMainVoice לא נוגע בו, ולכן "צור הקלטות
// בקולי" לא מוחק שמות.
const NAME_MARK = 'caller-name'
const VOICE_TTL = 10 * 60_000

/** השם בתוך הודעה (fill): קטע נפרד, כדי שהפתיח הקבוע יושמע מההקלטה והשם לבד. */
export const nameFile = (name: string): TlFile => ({ text: name, voice: NAME_MARK })
const isName = (f: TlFile): f is { text: string; voice: string } => 'text' in f && f.voice === NAME_MARK

const knownNames = new Set<string>()
let voiceCache: { at: number; id: string | null } | null = null

// ⚠️ רק הקול השמור בהגדרות: resolveVoiceId פונה ל-ElevenLabs (listVoices) כשאין קול שמור.
async function nameVoiceId(): Promise<string | null> {
  if (voiceCache && Date.now() - voiceCache.at < VOICE_TTL) return voiceCache.id
  const id = (await getElevenConfig().catch(() => null))?.voiceId || null
  voiceCache = { at: Date.now(), id }
  return id
}

/** קישור להקלטת השם אם כבר קיימת; אחרת הטקסט עצמו. לעולם לא יוצר הקלטה. */
async function nameVoice(name: string, idx: Index | null): Promise<TlFile> {
  const plain: TlFile = { text: name }
  try {
    const voiceId = await nameVoiceId()
    if (!voiceId) return plain
    const h = voiceHash(voiceId, name)
    if (knownNames.has(h) || (idx?.voiceId === voiceId && idx.hashes[h] !== undefined)) return link(h)
    const db = getServiceClient()
    if (!db) return plain
    const { data: exists } = await db.storage.from(BUCKET).exists(voicePath(h))
    if (exists) { knownNames.add(h); return link(h) }
    return plain
  } catch {
    return plain
  }
}

const mapFiles = (result: TlResult, fn: (f: TlFile) => TlFile): TlResult => {
  const one = (r: TlResponse): TlResponse => ('files' in r && r.files ? { ...r, files: r.files.map(fn) } as TlResponse : r)
  return Array.isArray(result) ? result.map(one) : one(result)
}
const plainNames = (result: TlResult) => mapFiles(result, (f) => (isName(f) ? { text: f.text } : f))

/**
 * 🔴 24.11 11:50: מרגע שנכתב האינדקס (121 קבצים) המתקשרים לא שמעו כלום. הפניות לשלוחת
 * החגים צנחו בשני שלישים, ו-key=ERROR חזר כל 6 שניות (זמן ההמתנה עובר בשקט). לכן הקישורים
 * כבויים כברירת מחדל, ונדלקים רק עם PHONE_VOICE_FILES=1 אחרי אימות בשיחה אמיתית.
 */
const SWITCH_KEY = 'phone_voice_files'
let switchCache: { at: number; on: boolean } | null = null

/** המתג מהמסך (app_settings). כל כשל בקריאה → כבוי, כלומר טקסט. */
async function readSwitch(): Promise<boolean> {
  if (switchCache && Date.now() - switchCache.at < TTL) return switchCache.on
  let on = false
  try {
    const db = getServiceClient()
    if (db) {
      const { data } = await db.from('app_settings').select('value').eq('key', SWITCH_KEY).maybeSingle()
      on = data?.value === '1'
    }
  } catch { on = false }
  switchCache = { at: Date.now(), on }
  return on
}

/** משתנה הסביבה PHONE_VOICE_FILES=1 או המתג שבמסך הניהול. */
export const voiceFilesEnabled = async () => process.env.PHONE_VOICE_FILES === '1' || (await readSwitch())

export type SwitchStatus = { env: boolean; setting: boolean; effective: boolean }

export async function getVoiceSwitch(): Promise<SwitchStatus> {
  switchCache = null
  const env = process.env.PHONE_VOICE_FILES === '1'
  const setting = await readSwitch()
  return { env, setting, effective: env || setting }
}

export type SwitchResult = { ok: boolean; on: boolean; error?: string }

/**
 * בדיקת בטיחות לפני הדלקה (24.11: קישורים שבורים גרמו למתקשרים לא לשמוע כלום):
 * האינדקס לא ריק, וקובץ לדוגמה נטען מהכתובת הציבורית עם סוג תוכן של שמע.
 */
export async function checkVoiceReady(fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; error?: string }> {
  const idx = await readIndex()
  const hashes = Object.keys(idx?.hashes ?? {})
  if (!idx?.voiceId || !hashes.length) return { ok: false, error: 'אין עדיין הקלטות. לחצו קודם על "צור הקלטות בקולי"' }
  const sample = hashes[0]
  const url = `${SITE}/api/telephony/voice/${sample}.wav`
  try {
    const res = await fetchImpl(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok) return { ok: false, error: `קובץ לדוגמה לא נטען (${res.status}) מ-${url}` }
    if (!type.startsWith('audio/')) return { ok: false, error: `קובץ לדוגמה חזר בסוג תוכן ${type || 'ריק'}, לא שמע` }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: `קובץ לדוגמה לא נטען: ${e instanceof Error ? e.message : 'שגיאה'}` }
  }
}

/** מדליק (רק אחרי בדיקת בטיחות) או מכבה את ההשמעה כקבצים, בלי העלאה מחדש. */
export async function setVoiceSwitch(on: boolean, fetchImpl: typeof fetch = fetch): Promise<SwitchResult> {
  const db = getServiceClient()
  if (!db) return { ok: false, on: false, error: 'אין חיבור למסד' }
  if (on) {
    const check = await checkVoiceReady(fetchImpl)
    if (!check.ok) return { ok: false, on: false, error: check.error }
  }
  const { error } = await db.from('app_settings').upsert(
    { key: SWITCH_KEY, value: on ? '1' : '0', updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) return { ok: false, on: false, error: error.message }
  switchCache = { at: Date.now(), on }
  return { ok: true, on }
}

/** מחליף {text} קבוע ושם מתקשר בקישור לקובץ הקול, כשקיים. כל כשל → טקסט. */
export async function applyVoice(result: TlResult, call: { ext?: string; phone?: string } = {}): Promise<TlResult> {
  // 🔴 31.12: קול ביידיש קודם לכל (תמיד, גם כשהמתג כבוי). קטע בלי יידיש בשלוחה — ממשיך כרגיל.
  result = await applyYiddish(result, call.ext)
  // 🔴 06.12: קבצים שהועלו לשלוחה עצמה (fileName) — ראו mainVoiceUpload. קטע שלא הועלה נשאר טקסט.
  const up = call.ext ? await uploadedFor(call.ext, call.phone).catch(() => null) : null
  if (up) {
    try {
      const idx = await cachedIndex()
      if (idx?.voiceId) {
        const vid = idx.voiceId
        return mapFiles(result, (f): TlFile => {
          if (isName(f)) return { text: f.text }
          if (!('text' in f) || f.voice) return f
          const h = voiceHash(vid, f.text)
          return up.has(h) ? { fileName: h } : f
        })
      }
    } catch (e) {
      console.warn('[telephony:voice] קבצים שהועלו — נפילה לטקסט:', e instanceof Error ? e.message : e)
    }
  }
  if (!(await voiceFilesEnabled())) return plainNames(result)
  try {
    const idx = await cachedIndex()
    const names = new Map<string, TlFile>()
    mapFiles(result, (f) => { if (isName(f)) names.set(f.text, { text: f.text }); return f })
    await Promise.all([...names.keys()].map(async (n) => names.set(n, await nameVoice(n, idx))))
    return mapFiles(result, (f): TlFile => {
      if (isName(f)) return names.get(f.text) ?? { text: f.text }
      if (!('text' in f) || f.voice || !idx?.voiceId) return f
      const h = voiceHash(idx.voiceId, f.text)
      return idx.hashes[h] === undefined ? f : link(h)
    })
  } catch (e) {
    console.warn('[telephony:voice] נפילה לטקסט:', e instanceof Error ? e.message : e)
    return plainNames(result)
  }
}

/** לבדיקות בלבד. */
export function resetNameVoiceState() {
  knownNames.clear(); voiceCache = null; cache = null; switchCache = null
}
type TlResponse = Exclude<TlResult, unknown[]>

/** הקול "my voice": השמור בהגדרות, ואם אין — לפי שם מתוך החשבון (ונשמר). */
export async function resolveVoiceId(): Promise<string | null> {
  const cfg = await getElevenConfig()
  if (cfg?.voiceId) return cfg.voiceId
  const res = await listVoices()
  const v = res.voices?.find((x) => VOICE_NAME.test(x.name))
  if (!v) return null
  await saveElevenConfig({ voiceId: v.voiceId })
  return v.voiceId
}

/**
 * משפטים שתלויים במוקד או בעיר (3.12): נוצרים פעם אחת כאן, ובשיחה רק מחפשים אותם באינדקס.
 * חייבים להיות זהים תו בתו למה שהשלוחה שולחת: אותו fill ואותו fillItem.
 */
export async function collectCenterSegments(h: Record<string, { text?: string }>): Promise<string[]> {
  const db = getServiceClient()
  if (!db) return []
  const { data } = await db.from('holiday_centers').select('id, city, name, region, sort_order, address, hours')
  const centers = (data ?? []) as (CenterRow & { address: string | null; hours: string | null })[]
  const set = new Set<string>()
  const add = (t: string) => { if (t && t.trim()) set.add(t) }
  for (const c of centers) {
    // 🔴 06.12: משפט "המוקד שאתם משובצים אליו" המלא לכל מוקד — בקול המוקלט.
    const assignedTpl = h.center_assigned?.text
    if (assignedTpl) for (const f of fill(assignedTpl, assignedCenterVars(c))) if ('text' in f) add(f.text)
    const label = centerLabel(c) ?? c.name
    for (const key of ['center_confirm', 'center_success_lock', 'center_success']) {
      const tpl = h[key]?.text
      if (tpl) for (const f of fill(tpl, { center: label })) if ('text' in f) add(f.text)
    }
    add(spokenCenterName(c) || label)
  }
  // 🔴 09.12: הודעות דחופות למוקד (holiday_center_notices:<dist>) — בקול המוקלט, ולא נמחקות בסנכרון.
  try {
    const { data: notices } = await db.from('app_settings').select('value').like('key', 'holiday_center_notices:%')
    for (const r of (notices ?? []) as { value: string }[]) {
      try {
        for (const x of Object.values(JSON.parse(r.value) as Record<string, { text?: unknown }>)) {
          if (typeof x?.text === 'string') add(x.text.trim())
        }
      } catch { /* ערך פגום — מדלגים */ }
    }
  } catch { /* בלי הודעות — שאר המשפטים ממשיכים */ }
  const cityTpl = h.ask_city_item?.text || CITY_ITEM_DEFAULT
  const centerTpl = h.ask_center_item?.text || CENTER_ITEM_DEFAULT
  for (const city of citiesByNumber(centers)) {
    add(fillItem(cityTpl, { city: city.city, number: city.number }))
    if (city.centers.length < 2) continue
    // מיקום המוקד ברשימת העיר משתנה לפי מה שפתוח, ולכן כל מוקד בכל מיקום אפשרי.
    for (const c of city.centers) {
      for (let i = 1; i <= city.centers.length; i++) add(fillItem(centerTpl, { center: c.name, number: i }))
    }
  }
  return [...set]
}

/** כל הטקסטים הקבועים של MAIN (תפריט, חגים, יולדות) וגם משפטי המוקדים והערים, בלי כפילויות. */
export async function collectMainSegments(): Promise<string[]> {
  const [m, h, y] = await Promise.all([getMainMenuMessages(), getHolidayMessages(), getMaternityMessages()])
  const set = new Set<string>()
  for (const group of [m, h, y]) {
    for (const v of Object.values(group)) for (const s of constantSegments(v?.text ?? '')) set.add(s)
  }
  for (const s of await collectCenterSegments(h).catch(() => [])) set.add(s)
  for (const s of FIXED_PHRASES) set.add(s)
  return [...set]
}

export type SyncResult = { ok: boolean; total: number; created: number; failed: number; error?: string }

/** יוצר קבצים לקטעים שחסרים. נעצר בכשל ראשון (מכסה/מפתח), והקיימים ממשיכים להתנגן. */
export async function syncMainVoice(): Promise<SyncResult> {
  const db = getServiceClient()
  if (!db) return { ok: false, total: 0, created: 0, failed: 0, error: 'אין חיבור למסד' }
  const voiceId = await resolveVoiceId()
  if (!voiceId) return { ok: false, total: 0, created: 0, failed: 0, error: 'לא נמצא קול בשם my voice' }
  const segments = await collectMainSegments()
  const prev = await readIndex()
  const hashes: Record<string, string> = prev?.voiceId === voiceId ? { ...prev.hashes } : {}
  const wanted: Record<string, string> = {}
  let created = 0, failed = 0, error: string | undefined
  for (const text of segments) {
    const h = voiceHash(voiceId, text)
    wanted[h] = text
    if (hashes[h] !== undefined) continue
    if (error) { failed++; continue }
    const gen = await generateSpeech(text, { voiceId, outputFormat: FORMAT })
    if (!gen.ok || !gen.audio) { error = gen.error ?? 'יצירה נכשלה'; failed++; continue }
    const up = await db.storage.from(BUCKET).upload(voicePath(h), Buffer.from(gen.audio), { contentType: 'audio/wav', upsert: true })
    if (up.error) { error = up.error.message; failed++; continue }
    hashes[h] = text
    created++
  }
  // נוסחים שהוחלפו נשארים באחסון אך יוצאים מהאינדקס, כך שלא יושמעו.
  const kept: Record<string, string> = {}
  for (const h of Object.keys(wanted)) if (hashes[h] !== undefined) kept[h] = wanted[h]
  await writeIndex({ voiceId, hashes: kept })
  cache = null
  return { ok: !error, total: segments.length, created, failed, error }
}

export async function loadVoiceFile(hash: string): Promise<ArrayBuffer | null> {
  const db = getServiceClient()
  if (!db) return null
  const { data } = await db.storage.from(BUCKET).download(voicePath(hash))
  return data ? await data.arrayBuffer() : null
}
