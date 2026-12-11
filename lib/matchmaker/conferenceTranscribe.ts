// תמלול הקלטות הרישום לכנס השדכנים (שם ועיר) ב-ElevenLabs, ועותק של כל הקלטה אצלנו להשמעה במסך.
//
// 🔴 07.12: עד היום נשמר בשדה ההקלטה רק "17791" — שם ברירת המחדל שטכנוליין מחזירה ב-<name>, ולא
// הקובץ. ההקלטות עצמן קיימות בשלוחה (filesList), וכל אחת נושאת details.callId. לכן:
//   • שיחה חדשה: נשמר FILEID_name / FILEID_city ישירות מהשיחה (conferenceTurn).
//   • נרשם ישן: מאתרים את ההקלטות לפי מזהה השיחה — הראשונה בזמן = שם, השנייה = עיר
//     (הזרימה קבועה: שם ואז עיר, בלי הקלטה חוזרת).
// ⚠️ filesList/fileDownload עובדים בלי IP מאושר (נבדק 07.12 מחוץ לשרת), כמו ההורדה ביריד.
// ⚠️ הערך הסופי (name_text/city_text) ממולא מהתמלול רק כשהוא ריק או עדיין זהה לתמלול הקודם:
// תיקון ידני של המשרד לא נדרס בתמלול חוזר.
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/apiAuth'
import { getSystem } from '@/lib/telephony/systems'
import { transcribeHebrewDetailed } from '@/lib/elevenStt'
import { getCities } from '@/lib/govData'
import { matchStreet } from '@/lib/streetMatch'
import { REG_COLS, cleanTranscript, type ConfKind, type ConfRegistration } from './conference'
import { isWebRegistration } from './conferenceWeb'

const TABLE = 'matchmaker_conference_registrations'
const TL_FILES = 'https://api.tlivr.com/ivrFilesApi.php'
const KINDS: ConfKind[] = ['name', 'city']

export const storageKey = (id: string, kind: ConfKind) => `matchmakers/conference/${id}/${kind}.mp3`

type TlFileRow = { name?: string; ivrName?: string; time?: string | number; id?: number; trash?: number; details?: { callId?: string } }

function tlUrl(action: string, query: Record<string, string>): string | null {
  const apiKey = getSystem('matchmakers').apiKey
  if (!apiKey) return null
  return `${TL_FILES}?${new URLSearchParams({ action, ...query, apiKey })}`
}

/** ההקלטות של שלוחה בטכנוליין, מקובצות לפי מזהה שיחה ומסודרות לפי זמן. */
export async function recordingsByCall(extensionId: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  const url = /^\d+$/.test(extensionId) ? tlUrl('filesList', { extensionId }) : null
  if (!url) return out
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
  const list = await res.json().catch(() => null) as TlFileRow[] | null
  if (!Array.isArray(list)) throw new Error('רשימת ההקלטות בטכנוליין לא התקבלה')
  return groupRecordings(list)
}

/** טהור (לבדיקות): רק קבצי record_ שאינם באשפה, לפי שיחה, הראשון בזמן קודם. */
export function groupRecordings(list: TlFileRow[]): Map<string, string[]> {
  const rows = list
    .filter((f) => !f.trash && f.ivrName && String(f.name ?? '').startsWith('record_') && f.details?.callId)
    .sort((a, b) => Number(a.time) - Number(b.time) || Number(a.id) - Number(b.id))
  const out = new Map<string, string[]>()
  for (const f of rows) {
    const c = String(f.details!.callId)
    out.set(c, [...(out.get(c) ?? []), String(f.ivrName)])
  }
  return out
}

export async function downloadTl(fileId: string): Promise<ArrayBuffer | null> {
  const url = tlUrl('fileDownload', { audio: fileId })
  if (!url) return null
  for (let i = 0; i < 2; i++) {
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
      const ct = res.headers.get('content-type') ?? ''
      if (res.ok && !ct.includes('json') && !ct.includes('html')) {
        const buf = await res.arrayBuffer()
        if (buf.byteLength > 500) return buf
      }
    } catch { /* ניסיון נוסף */ }
  }
  return null
}

/** ההקלטה מהעותק אצלנו, ואם אין — מטכנוליין (ונשמר עותק). */
export async function loadAudio(db: SupabaseClient, r: ConfRegistration, kind: ConfKind): Promise<ArrayBuffer | null> {
  const stored = r[`${kind}_storage`]
  if (stored) {
    const { data } = await db.storage.from('documents').download(stored)
    if (data) return data.arrayBuffer()
  }
  const fileId = r[`${kind}_file_id`]
  if (!fileId) return null
  const audio = await downloadTl(fileId)
  if (!audio) return null
  const key = storageKey(r.id, kind)
  const up = await db.storage.from('documents').upload(key, audio, { contentType: 'audio/mpeg', upsert: true })
  if (!up.error) {
    r[`${kind}_storage`] = key
    await db.from(TABLE).update({ [`${kind}_storage`]: key }).eq('id', r.id)
  }
  return audio
}

/** היישוב הרשמי הקרוב לתמלול העיר ("בית שם" → בית שמש). ריק כשאין התאמה אחת ברורה. */
export function suggestCity(transcript: string, cities: readonly string[]): string {
  const t = cleanTranscript(transcript)
  if (!t) return ''
  return matchStreet(t, cities)?.street ?? ''
}

async function stt(audio: ArrayBuffer) {
  let last: { ok: false; error: string } = { ok: false, error: 'התמלול נכשל' }
  for (let i = 0; i < 3; i++) {
    const r = await transcribeHebrewDetailed(audio, { timeoutMs: 30_000, filename: 'recording.mp3', mimeType: 'audio/mpeg' })
    if (r.ok) return r
    last = r
  }
  return last
}

/** ערך סופי חדש: רק אם עדיין ריק, או שלא נערך מאז התמלול הקודם. */
function nextFinal(current: string, prevTranscript: string | null, fresh: string): string | undefined {
  if (!fresh) return undefined
  if (!current.trim() || current.trim() === cleanTranscript(prevTranscript)) return fresh
  return undefined
}

/** מתמלל שורה אחת (שם ועיר) ומעדכן אותה. מחזיר את השורה המעודכנת. */
export async function transcribeRegistration(
  db: SupabaseClient, r: ConfRegistration, ctx: { byCall?: Map<string, string[]>; cities?: readonly string[] } = {},
): Promise<ConfRegistration> {
  const patch: Record<string, unknown> = {}
  const errors: string[] = []
  const found = r.call_id ? ctx.byCall?.get(r.call_id) ?? [] : []
  const heard: Partial<Record<ConfKind, string>> = {}

  for (const [i, kind] of KINDS.entries()) {
    const label = kind === 'name' ? 'השם' : 'העיר'
    if (!r[`${kind}_file_id`] && found[i]) { r[`${kind}_file_id`] = found[i]; patch[`${kind}_file_id`] = found[i] }
    if (!r[`${kind}_file_id`] && !r[`${kind}_storage`]) { errors.push(`הקלטת ${label} לא נמצאה בטכנוליין`); continue }
    const audio = await loadAudio(db, r, kind)
    if (!audio) { errors.push(`הורדת הקלטת ${label} מטכנוליין נכשלה`); continue }
    const res = await stt(audio)
    if (!res.ok) { errors.push(`תמלול ${label}: ${res.error}`); continue }
    heard[kind] = res.text
    patch[`${kind}_transcript`] = res.text
  }

  if (heard.name !== undefined) {
    const v = nextFinal(r.name_text, r.name_transcript, cleanTranscript(heard.name))
    if (v !== undefined) patch.name_text = v
  }
  if (heard.city !== undefined) {
    const suggested = suggestCity(heard.city, ctx.cities ?? [])
    patch.city_suggested = suggested
    const v = nextFinal(r.city_text, r.city_transcript, suggested || cleanTranscript(heard.city))
    if (v !== undefined) patch.city_text = v
  }
  patch.transcribe_error = errors.join(' · ')
  patch.transcribed_at = errors.length ? null : new Date().toISOString()
  patch.updated_at = new Date().toISOString()

  const { data, error } = await db.from(TABLE).update(patch).eq('id', r.id).select(REG_COLS).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as unknown as ConfRegistration) ?? { ...r, ...patch }
}

/** תמלול שורות לפי מזהים, או כל מי שעוד לא תומלל (כולל תקלות קודמות כש-includeErrors). */
export async function transcribeMany(
  db: SupabaseClient, opts: { ids?: string[]; includeErrors?: boolean } = {},
): Promise<{ done: number; failed: number }> {
  let q = db.from(TABLE).select(REG_COLS).order('created_at', { ascending: true }).limit(500)
  if (opts.ids?.length) q = q.in('id', opts.ids)
  else q = q.is('transcribed_at', null)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  const rows = ((data ?? []) as unknown as ConfRegistration[])
    // נרשמי האתר הקלידו שם ועיר ואין להם הקלטה לתמלל
    .filter((r) => !isWebRegistration(r))
    .filter((r) => opts.ids?.length || opts.includeErrors || !r.transcribe_error)
  if (!rows.length) return { done: 0, failed: 0 }

  // איתור ההקלטות של נרשמים ישנים: שלוחה אחת לכל קבוצה (השם שטכנוליין החזירה הוא מספר השלוחה)
  const byCall = new Map<string, string[]>()
  const exts = new Set(rows.filter((r) => !r.name_file_id || !r.city_file_id).map((r) => r.name_audio).filter((e) => /^\d+$/.test(e)))
  for (const ext of exts) {
    try { for (const [k, v] of await recordingsByCall(ext)) byCall.set(k, v) } catch (e) {
      console.warn('[conference/stt] רשימת ההקלטות נכשלה:', e instanceof Error ? e.message : e)
    }
  }
  const cities = await getCities(db).catch(() => [] as string[])

  let done = 0, failed = 0
  for (const r of rows) {
    try {
      const out = await transcribeRegistration(db, r, { byCall, cities })
      if (out.transcribe_error) failed++; else done++
    } catch (e) {
      failed++
      console.error('[conference/stt] שורה נכשלה:', r.id, e instanceof Error ? e.message : e)
    }
  }
  console.log(`[conference/stt] תומללו ${done}, נכשלו ${failed}`)
  return { done, failed }
}

// ── ריצה ברקע (אחרי רישום בטלפון, או בכניסה למסך כשיש ממתינים) ──
let running: Promise<unknown> | null = null
let again = false

export function isTranscribing() { return running !== null }

/** מתמלל ברקע את כל מי שממתין. קריאה בזמן ריצה מסומנת לסבב נוסף, לא מריצה במקביל. */
export function kickConferenceTranscribe(opts: { includeErrors?: boolean } = {}): void {
  if (running) { again = true; return }
  const db = getServiceClient()
  if (!db) return
  running = (async () => {
    do {
      again = false
      await transcribeMany(db, opts).catch((e) => console.error('[conference/stt] נכשל:', e instanceof Error ? e.message : e))
    } while (again)
  })().finally(() => { running = null })
}
