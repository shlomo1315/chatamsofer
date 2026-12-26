// הקלטות בקו הקוויטלאך: הורדה מטכנוליין במפתח של המערכת שממנה הגיעה השיחה בלבד
// (21.12: הקו רץ על מספר הכינוס, מערכת 'matchmakers'; המערכת 'kvitel' נשארה לקו נפרד בעתיד),
// עותק בדלי documents, ותמלול ב-ElevenLabs.
// ⚠️ best-effort: כשל לעולם אינו מפיל שיחה — ההקלטה נשארת בטכנוליין, והמסך מראה שאין תמלול.
import type { SupabaseClient } from '@supabase/supabase-js'
import { getSystem } from '../systems'
import type { TelephonySystemId } from '../types'
import { transcribeHebrew } from '@/lib/elevenStt'
import { cleanTranscript } from '@/lib/matchmaker/conference'
import { closestCities, commonCities, shasCities } from '@/lib/shas/cities'

const TL_FILES = 'https://api.tlivr.com/ivrFilesApi.php'

export async function downloadKvitelLineFile(fileId: string | undefined, timeoutMs = 5000, system: TelephonySystemId = 'kvitel'): Promise<ArrayBuffer | null> {
  const apiKey = getSystem(system).apiKey
  if (!fileId || !apiKey) return null
  try {
    const url = `${TL_FILES}?${new URLSearchParams({ action: 'fileDownload', audio: fileId, apiKey })}`
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })
    const ct = res.headers.get('content-type') ?? ''
    if (!res.ok || ct.includes('json')) return null
    const buf = await res.arrayBuffer()
    return buf.byteLength > 500 ? buf : null
  } catch (e) {
    console.warn('[tl-kvitel] הורדת הקלטה נכשלה:', e instanceof Error ? e.message : e)
    return null
  }
}

/** שמירת עותק בדלי. מחזיר את הנתיב, או null. */
export async function storeAudio(db: SupabaseClient, key: string, audio: ArrayBuffer): Promise<string | null> {
  const up = await db.storage.from('documents').upload(key, audio, { contentType: 'audio/mpeg', upsert: true })
  if (up.error) { console.warn('[tl-kvitel] העלאת הקלטה נכשלה:', up.error.message); return null }
  return key
}

const safe = (v: string) => v.replace(/[^\w-]/g, '').slice(0, 80) || 'call'

/**
 * הקלטה בתוך שיחה חיה (שם / עיר בחלוקת הש"ס): הורדה, עותק ותמלול במקביל, עם תקרת זמן.
 * מחזיר את התמלול (ElevenLabs, ואם אין — התמלול של טכנוליין) ואת נתיב העותק.
 */
export async function hearInCall(db: SupabaseClient, callId: string, rec: { fileId?: string; tlText?: string },
  kind: 'first' | 'last' | 'city', take: number, system: TelephonySystemId = 'kvitel'): Promise<{ text: string; audio: string | null }> {
  const t0 = Date.now()
  const audio = await downloadKvitelLineFile(rec.fileId, 5000, system)
  if (!audio) return { text: cleanTranscript(rec.tlText), audio: null }
  const [heard, stored] = await Promise.all([
    transcribeHebrew(audio, { timeoutMs: 6000, filename: `${kind}.mp3`, mimeType: 'audio/mpeg' }).catch(() => null),
    storeAudio(db, `shas/calls/${safe(callId)}/${kind}-${take}.mp3`, audio).catch(() => null),
  ])
  const text = cleanTranscript(heard || rec.tlText)
  console.log(`[tl-kvitel/stt] ${kind} ${Date.now() - t0}ms ${heard ? 'תומלל' : 'ללא תמלול'} call=${callId}`)
  return { text, audio: stored }
}

/** היישובים מהרשימה הקרובים לתמלול העיר ("בני ברג" → בני ברק), מהקרוב לרחוק. */
export async function matchCities(db: SupabaseClient, text: string): Promise<{ names: string[]; sure: boolean }> {
  const t = cleanTranscript(text)
  return t ? closestCities(t, await shasCities(db).catch(() => []), 9) : { names: [], sure: false }
}

/** הערים לבחירה בהקשה, כשהדיבור לא הובן. */
export const cityMenu = async (db: SupabaseClient): Promise<string[]> => commonCities(await shasCities(db).catch(() => []))

/**
 * 22.12: השם הפרטי ושם המשפחה מוקלטים בנפרד — לכרטיס הלומד נשמר קובץ אחד (MP3 נשמע ברצף כשמחברים
 * את הבתים, וכל ההקלטות מאותו מקור). כשל = null, והכרטיס יקבל את ההקלטה הראשונה.
 */
export async function joinCallAudio(db: SupabaseClient, callId: string, paths: string[]): Promise<string | null> {
  // רק עותקים שלנו בדלי (לא מזהה קובץ של טכנוליין)
  if (paths.length < 2 || paths.some((p) => !p.startsWith('shas/'))) return null
  try {
    const parts = await Promise.all(paths.map(async (p) => {
      const { data } = await db.storage.from('documents').download(p)
      return data ? new Uint8Array(await data.arrayBuffer()) : null
    }))
    if (parts.some((p) => !p)) return null
    const all = new Uint8Array(parts.reduce((n, p) => n + p!.byteLength, 0))
    let at = 0
    for (const p of parts) { all.set(p!, at); at += p!.byteLength }
    return await storeAudio(db, `shas/calls/${safe(callId)}/name.mp3`, all.buffer)
  } catch (e) {
    console.warn('[tl-kvitel] חיבור הקלטות השם נכשל:', e instanceof Error ? e.message : e)
    return null
  }
}
