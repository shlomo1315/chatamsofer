// הקלטות רישום הכנס: יצירה חד-פעמית בקול המשובט של שלמה (ElevenLabs, הקול "my voice")
// להודעות שאין להן הקלטה, והעלאה של כל ההקלטות לאחסון של טכנוליין, לשלוחה שממנה המרכזיה פונה.
//
// 🔴 2.12: קישור חיצוני (fileLink) שתק בשיחה. רק קובץ שנמצא אצל טכנוליין מושמע (fileName), ולכן
// השיחה משמיעה הקלטה רק אחרי שההעלאה לשלוחה הצליחה, ועד אז מקריאה את הטקסט.
// ⚠️ יצירה רק פעם אחת לכל הודעה (generated): הודעה שנמחקה במסך חוזרת לטקסט ולא נוצרת שוב.
// ⚠️ "terms" לא נוצרת: הטקסט שלה הוא מקום שמור ("כאן יוקרא תקנון הכנס"), לא התקנון עצמו.
import { randomBytes } from 'node:crypto'
import { getServiceClient } from '@/lib/apiAuth'
import { acquireSettingsLock, releaseSettingsLock } from '@/lib/backupLock'
import { generateSpeech } from '@/lib/elevenTts'
import { resolveVoiceId } from '@/lib/telephony/voiceFiles'
import { uploadRecording } from '@/lib/telephony/tree'
import { VOICE_TEXTS } from '@/lib/telephony/matchmakers/conferenceTurn'
import { LINE_VOICE_IDS } from '@/lib/telephony/kvitel/lineVoice'
import {
  TL_SETTING_KEY, VOICES_BUCKET, VOICES_DIR, VOICES_SETTING_KEY, VOICE_MESSAGES,
  parseTlState, parseVoiceMap, pendingUploads, tlNameOf, type TlVoiceState, type VoiceId, type VoiceMap,
} from './conferenceVoices'
import { checkWav } from './wav'

type Db = NonNullable<ReturnType<typeof getServiceClient>>

const LOCK_KEY = 'matchmakers_voices_sync_lock'
const LOCK_TTL_MS = 10 * 60 * 1000
/** הודעות שלא נוצרות בקול המשובט (מקום שמור לטקסט אמיתי). */
// 16.12: ההודעה ובקשת ההקשה של אישור ההשתתפות הן ההקלטה ששלמה אישר בדיוק (Herzl Ben), והועלו כקבצים.
const NO_GENERATE = new Set<VoiceId>(['terms', 'attend_msg', 'attend_ask', 'kenes_ann'])
/** קול ElevenLabs Herzl Ben (ספריית הקולות, עברית מקצועי) — שנבחר להודעת אישור ההשתתפות. */
export const HERZL_VOICE_ID = '6Ijsl5024dyMrE00loVE'
/** הודעות שנוצרות בקול אחר מהקול המשובט, כדי שיישמעו כהמשך של אותה הודעה. */
// 21.12: כל ההודעות של קו היכל החתם סופר (line_*) בקול Herzl
const VOICE_OVERRIDE: Partial<Record<VoiceId, string>> = { attend_yes: HERZL_VOICE_ID, attend_no: HERZL_VOICE_ID, closed: HERZL_VOICE_ID }
const voiceFor = (id: VoiceId, fallback: string) => VOICE_OVERRIDE[id] ?? (LINE_VOICE_IDS.has(id) ? HERZL_VOICE_ID : fallback)

export type ConferenceVoiceSync = {
  ok: boolean
  generated: number
  uploaded: number
  /** כמה הודעות כבר מושמעות מהקלטה בשלוחה */
  ready: number
  total: number
  error?: string
  skipped?: 'locked' | 'no-db'
}

async function readSetting(db: Db, key: string): Promise<string | null> {
  const { data } = await db.from('app_settings').select('value').eq('key', key).maybeSingle()
  return (data?.value as string | undefined) ?? null
}

async function writeSetting(db: Db, key: string, value: unknown) {
  const { error } = await db.from('app_settings').upsert(
    { key, value: JSON.stringify(value), updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
}

/** הודעות שעדיין לא הוקלטו ולא נוצרו בעבר. */
export function toGenerate(map: VoiceMap, state: TlVoiceState): VoiceId[] {
  const done = new Set(state.generated)
  return VOICE_MESSAGES.map((m) => m.id).filter((id) => !map[id] && !done.has(id) && !NO_GENERATE.has(id))
}

async function generateMissing(db: Db, state: TlVoiceState): Promise<{ created: number; error?: string }> {
  const ids = toGenerate(parseVoiceMap(await readSetting(db, VOICES_SETTING_KEY)), state)
  if (!ids.length) return { created: 0 }
  const voiceId = await resolveVoiceId().catch(() => null)
  if (!voiceId) return { created: 0, error: 'לא נמצא ב-ElevenLabs קול בשם my voice' }
  let created = 0
  for (const id of ids) {
    const gen = await generateSpeech(VOICE_TEXTS[id], { voiceId: voiceFor(id, voiceId), outputFormat: 'pcm_8000' })
    if (!gen.ok || !gen.audio) return { created, error: gen.error ?? 'היצירה ב-ElevenLabs נכשלה' }
    const buf = new Uint8Array(gen.audio)
    const check = checkWav(buf)
    if (!check.ok) return { created, error: `הקובץ שנוצר ל"${id}" אינו תקין: ${check.error}` }
    const file = `${id}-${randomBytes(6).toString('hex')}.wav`
    const up = await db.storage.from(VOICES_BUCKET).upload(`${VOICES_DIR}/${file}`, Buffer.from(buf), { contentType: 'audio/wav', upsert: false })
    if (up.error) return { created, error: 'שמירת הקובץ שנוצר נכשלה' }
    // קריאה מחדש לפני כתיבה: העלאה ידנית במקביל לא נדרסת, והודעה שהוקלטה בינתיים לא מוחלפת
    const map = parseVoiceMap(await readSetting(db, VOICES_SETTING_KEY))
    if (map[id]) { await db.storage.from(VOICES_BUCKET).remove([`${VOICES_DIR}/${file}`]); continue }
    await writeSetting(db, VOICES_SETTING_KEY, { ...map, [id]: file })
    state.generated = [...new Set([...state.generated, id])]
    await writeSetting(db, TL_SETTING_KEY, state)
    created++
  }
  return { created }
}

async function uploadPending(db: Db, state: TlVoiceState, ext: string): Promise<{ uploaded: number; error?: string }> {
  const map = parseVoiceMap(await readSetting(db, VOICES_SETTING_KEY))
  if (state.ext !== ext) { state.ext = ext; state.uploaded = [] }
  let uploaded = 0
  for (const id of pendingUploads(map, state, ext)) {
    const file = map[id]!
    const name = tlNameOf(file)!
    const { data } = await db.storage.from(VOICES_BUCKET).download(`${VOICES_DIR}/${file}`)
    if (!data) return { uploaded, error: `הקובץ של "${id}" חסר באחסון` }
    const res = await uploadRecording('matchmakers', ext, name, await data.arrayBuffer(), `${name}.wav`)
    if (!res.ok) return { uploaded, error: `ההעלאה לטכנוליין נכשלה: ${res.error}` }
    state.uploaded = [...new Set([...state.uploaded, name])]
    await writeSetting(db, TL_SETTING_KEY, state)
    uploaded++
  }
  // שמות של קבצים שהוחלפו או נמחקו יוצאים מהרשימה (השיחה ממילא לא תבקש אותם)
  const live = new Set(Object.values(map).map((f) => tlNameOf(f!)).filter(Boolean) as string[])
  state.uploaded = state.uploaded.filter((n) => live.has(n))
  return { uploaded }
}

/**
 * יוצר הקלטות חסרות ומעלה לטכנוליין. ext = PBXextensionId; בלעדיו (עלייה בלי שיחה) נשמרת
 * השלוחה האחרונה שנראתה. לעולם לא זורק. נעילה במסד: מופע אחד בכל פעם.
 */
export async function syncConferenceVoices(ext?: string): Promise<ConferenceVoiceSync> {
  const empty = { generated: 0, uploaded: 0, ready: 0, total: VOICE_MESSAGES.length }
  const db = getServiceClient()
  if (!db) return { ok: false, ...empty, skipped: 'no-db' }
  if (!(await acquireSettingsLock(db, LOCK_KEY, LOCK_TTL_MS).catch(() => false))) return { ok: true, ...empty, skipped: 'locked' }
  try {
    const state = parseTlState(await readSetting(db, TL_SETTING_KEY))
    const target = ext && /^\d+$/.test(ext) ? ext : state.ext
    delete state.error
    const gen = await generateMissing(db, state)
    let up: { uploaded: number; error?: string } = { uploaded: 0 }
    if (target) up = await uploadPending(db, state, target)
    const error = gen.error ?? up.error ?? (target ? undefined : 'עוד לא ידוע לאיזו שלוחה בטכנוליין להעלות. הזינו את מזהה השלוחה למעלה, או התקשרו לקו פעם אחת')
    if (error) state.error = error
    await writeSetting(db, TL_SETTING_KEY, state)
    const map = parseVoiceMap(await readSetting(db, VOICES_SETTING_KEY))
    const ready = target ? VOICE_MESSAGES.length - VOICE_MESSAGES.filter((m) => !map[m.id]).length - pendingUploads(map, state, target).length : 0
    if (error) console.error(`[matchmakers-voice] ${error} · נוצרו ${gen.created}, הועלו ${up.uploaded}`)
    else if (gen.created || up.uploaded) console.log(`[matchmakers-voice] נוצרו ${gen.created}, הועלו ${up.uploaded} לשלוחה ${target}`)
    return { ok: !error, generated: gen.created, uploaded: up.uploaded, ready, total: VOICE_MESSAGES.length, ...(error ? { error } : {}) }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    console.error('[matchmakers-voice] שגיאה:', error)
    return { ok: false, ...empty, error }
  } finally {
    await releaseSettingsLock(db, LOCK_KEY).catch(() => {})
  }
}

// בשיחה: הפעלה ברקע לכל היותר פעם בחמש דקות לכל מופע, רק כשיש מה לעשות.
let lastKick = 0
export function kickConferenceVoiceSync(ext: string, needed: boolean) {
  if (!needed || !/^\d+$/.test(ext) || Date.now() - lastKick < 5 * 60 * 1000) return
  lastKick = Date.now()
  void syncConferenceVoices(ext).catch(() => {})
}

/** לבדיקות בלבד. */
export function __resetKick() { lastKick = 0 }
