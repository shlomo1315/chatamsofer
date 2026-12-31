// ─────────────────────────────────────────────────────────────────────────────
// 🔴 06.12 — ההקלטות בקול המשובט (ElevenLabs) מושמעות בטכנוליין מקובץ שהועלה
// לשלוחה עצמה (fileName), ולא מקישור חיצוני (fileLink).
//
// ⚠️ 24.11: fileLink שתק — המתקשרים לא שמעו כלום. אותה תקלה בשלוחת הכנס
// (#939): טכנוליין מנגנת רק קובץ שבאחסון שלה. לכן:
//   1. כל קטע באינדקס הקול (phone_voice_index) מועלה ב-uploadFile לשלוחה
//      שממנה מגיעה השיחה (PBXextensionId), בשם = ה-hash.
//   2. בשיחה: קטע שכבר הועלה לשלוחה הזו ⇒ { fileName: hash }; אחרת — טקסט.
//      אף פעם לא שקט בגלל קובץ חסר.
//
// 🔴 מצב (app_settings phone_voice_upload_mode): off | test | on.
//    test = רק המספרים ב-phone_voice_test_phones (06.12: הנייד של שלמה) — עד
//    שמישהו שמע בשיחה אמיתית שההקלטות מתנגנות.
// ─────────────────────────────────────────────────────────────────────────────
import { getServiceClient } from '@/lib/apiAuth'
import { acquireSettingsLock, releaseSettingsLock } from '@/lib/backupLock'
import { uploadRecording } from './tree'
import { YIDDISH_KEY, parseYiddishStore, yiddishHashes } from './yiddishStore'

const STATE_KEY = 'phone_main_voice_uploaded'
export const UPLOAD_MODE_KEY = 'phone_voice_upload_mode'
export const TEST_PHONES_KEY = 'phone_voice_test_phones'
const INDEX_KEY = 'phone_voice_index'
const LOCK_KEY = 'phone_main_voice_upload_lock'
const BUCKET = 'documents'
const DIR = 'phone-voice'

export type UploadMode = 'off' | 'test' | 'on'
type State = Record<string, string[]> // ext ⇒ hashes שהועלו

let cache: { at: number; state: State; mode: UploadMode; testPhones: string[] } | null = null
const TTL = 60_000

async function load(): Promise<{ state: State; mode: UploadMode; testPhones: string[] }> {
  if (cache && Date.now() - cache.at < TTL) return cache
  const db = getServiceClient()
  let state: State = {}, mode: UploadMode = 'off', testPhones: string[] = []
  if (db) {
    const { data } = await db.from('app_settings').select('key, value').in('key', [STATE_KEY, UPLOAD_MODE_KEY, TEST_PHONES_KEY])
    for (const r of (data ?? []) as { key: string; value: string }[]) {
      if (r.key === STATE_KEY) { try { state = JSON.parse(r.value) as State } catch { state = {} } }
      if (r.key === UPLOAD_MODE_KEY && (r.value === 'test' || r.value === 'on')) mode = r.value
      if (r.key === TEST_PHONES_KEY) { try { testPhones = (JSON.parse(r.value) as unknown[]).map(String) } catch { testPhones = [] } }
    }
  }
  cache = { at: Date.now(), state, mode, testPhones }
  return cache
}

const normPhone = (v: string) => String(v ?? '').replace(/\D/g, '').replace(/^972/, '').replace(/^0+/, '')

/** הקבצים שכבר בשלוחה — אם המצב מתיר לשיחה הזו. null ⇒ לא משתמשים בקבצים שהועלו. */
export async function uploadedFor(ext: string, caller: string | null | undefined): Promise<Set<string> | null> {
  if (!/^\d+$/.test(ext)) return null
  const { state, mode, testPhones } = await load().catch(() => ({ state: {} as State, mode: 'off' as UploadMode, testPhones: [] as string[] }))
  if (mode === 'off') return null
  const c = normPhone(String(caller ?? ''))
  if (mode === 'test' && !(c.length >= 8 && testPhones.some(p => normPhone(p) === c))) return null
  const list = state[ext]
  return list?.length ? new Set(list) : null
}

/**
 * 🔴 31.12 יידיש: הקבצים שכבר בשלוחה, בלי קשר למצב (off/test/on) — כי קול היידיש
 * מושמע תמיד. המצב ממשיך לקבוע רק את ההקלטות בעברית (uploadedFor).
 */
export async function uploadedAll(ext: string): Promise<Set<string>> {
  if (!/^\d+$/.test(ext)) return new Set()
  const { state } = await load().catch(() => ({ state: {} as State }))
  return new Set(state[ext] ?? [])
}

/** השלוחות שכבר קיבלו קבצים (= שלוחות שהשיחות מגיעות מהן). */
export async function knownExtensions(): Promise<string[]> {
  const { state } = await load()
  return Object.keys(state).filter((e) => /^\d+$/.test(e))
}

export type UploadSync = { ok: boolean; uploaded: number; total: number; error?: string; skipped?: string }

/** מעלה לשלוחה את כל הקטעים שבאינדקס ועוד לא הועלו. לעולם לא זורק. */
export async function syncMainVoiceUpload(ext: string): Promise<UploadSync> {
  if (!/^\d+$/.test(ext)) return { ok: false, uploaded: 0, total: 0, error: 'מזהה שלוחה לא תקין' }
  const db = getServiceClient()
  if (!db) return { ok: false, uploaded: 0, total: 0, skipped: 'no-db' }
  if (!(await acquireSettingsLock(db, LOCK_KEY, 15 * 60_000).catch(() => false))) return { ok: true, uploaded: 0, total: 0, skipped: 'locked' }
  let uploaded = 0, total = 0
  try {
    const { data: idxRow } = await db.from('app_settings').select('value').eq('key', INDEX_KEY).maybeSingle()
    const idx = idxRow?.value ? JSON.parse(String(idxRow.value)) as { hashes: Record<string, string> } : null
    // 🔴 31.12: גם קובצי היידיש (phone_yiddish) — ראשונים, כדי שקול שנוצר עכשיו יגיע מהר.
    const { data: yiRow } = await db.from('app_settings').select('value').eq('key', YIDDISH_KEY).maybeSingle()
    const yiddish = new Set(yiddishHashes(parseYiddishStore(yiRow?.value)))
    const hashes = [...new Set([...yiddish, ...Object.keys(idx?.hashes ?? {})])]
    total = hashes.length
    const { data: stRow } = await db.from('app_settings').select('value').eq('key', STATE_KEY).maybeSingle()
    let state: State = {}
    try { state = stRow?.value ? JSON.parse(String(stRow.value)) as State : {} } catch { state = {} }
    const done = new Set(state[ext] ?? [])
    const save = async () => {
      // קטעים שיצאו מהאינדקס (נוסח שהוחלף) יוצאים גם מהרשימה — השיחה ממילא לא תבקש אותם.
      state[ext] = [...done].filter(h => idx?.hashes[h] !== undefined || yiddish.has(h))
      await db.from('app_settings').upsert({ key: STATE_KEY, value: JSON.stringify(state), updated_at: new Date().toISOString() }, { onConflict: 'key' })
      cache = null
    }
    for (const h of hashes) {
      if (done.has(h)) continue
      const { data: file } = await db.storage.from(BUCKET).download(`${DIR}/${h}.wav`)
      if (!file) continue
      const res = await uploadRecording('main', ext, h, await file.arrayBuffer(), `${h}.wav`)
      if (!res.ok) {
        await save()
        console.error(`[voice-upload] ההעלאה לשלוחה ${ext} נכשלה: ${res.error} · הועלו ${uploaded}`)
        return { ok: false, uploaded, total, error: res.error }
      }
      done.add(h); uploaded++
      if (uploaded % 20 === 0) await save()
    }
    await save()
    if (uploaded) console.log(`[voice-upload] הועלו ${uploaded} קטעים לשלוחה ${ext} (סה"כ ${done.size}/${total})`)
    return { ok: true, uploaded, total }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    console.error('[voice-upload] שגיאה:', error)
    return { ok: false, uploaded, total, error }
  } finally {
    await releaseSettingsLock(db, LOCK_KEY).catch(() => {})
  }
}

// בשיחה: הפעלה ברקע לכל היותר פעם ב-10 דקות לכל שלוחה ולכל מופע.
const lastKick = new Map<string, number>()
export function kickMainVoiceUpload(ext: string) {
  if (!/^\d+$/.test(ext)) return
  const at = lastKick.get(ext) ?? 0
  if (Date.now() - at < 10 * 60_000) return
  lastKick.set(ext, Date.now())
  void syncMainVoiceUpload(ext)
}

/** לבדיקות בלבד. */
export function resetUploadCache() { cache = null; lastKick.clear() }
