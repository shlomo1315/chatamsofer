import type { SupabaseClient } from '@supabase/supabase-js'
import { storagePath } from '@/lib/docUrl'
import { transcribeHebrewDetailed } from '@/lib/elevenStt'
import { aiParseKvitelEmail, namesFromTranscriptText } from '@/lib/kvitelEmail'
import type { KvitelLineInput } from '@/lib/kvitel'
import { TRANSCRIPT_MARK, transcriptOf, withTranscript } from '@/lib/kvitelView'
export { TRANSCRIPT_MARK, transcriptOf, withTranscript } from '@/lib/kvitelView'

// תמלול הקלטה של בקשת קוויטל (כפתור "תמלול" במסך): ההקלטה נמשכת מהדלי, מתומללת ב-ElevenLabs,
// והשמות מפוענחים מהטקסט כמו במייל. משמש את /api/admin/kvitel/transcript.

const MIME: Record<string, string> = {
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg',
  m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', webm: 'audio/webm', amr: 'audio/amr', flac: 'audio/flac',
}
export function audioMime(url: string): { filename: string; mime: string } {
  const filename = storagePath(url).split('/').pop()?.split('?')[0] || 'recording.wav'
  const ext = filename.split('.').pop()?.toLowerCase() ?? ''
  return { filename, mime: MIME[ext] ?? 'audio/wav' }
}

export const MAX_AUDIO_BYTES = 25 * 1024 * 1024

type StorageReader = Pick<SupabaseClient, 'storage'>

// רק הקלטה ששמורה בדלי documents (צרופת מייל). כתובת חיצונית לא נמשכת מהשרת.
export async function loadRecording(db: StorageReader, url: string): Promise<{ audio: ArrayBuffer; filename: string; mime: string } | { error: string }> {
  if (url.startsWith('technoline:')) return { error: 'ההקלטה שמורה בטכנוליין, ועדיין אי אפשר לתמלל אותה מכאן.' }
  const path = storagePath(url)
  if (path === url && /^(https?:|\/)/.test(url)) return { error: 'ההקלטה לא שמורה במערכת, ואי אפשר לתמלל אותה.' }
  const { data, error } = await db.storage.from('documents').download(path)
  if (error || !data) return { error: 'טעינת ההקלטה נכשלה' }
  if (data.size > MAX_AUDIO_BYTES) return { error: 'ההקלטה גדולה מדי לתמלול' }
  return { audio: await data.arrayBuffer(), ...audioMime(url) }
}

// text ריק = ההקלטה שקטה (לא תקלה). ⚠️ קודם שקט וכשל החזירו אותה שגיאה.
export async function transcribeRecording(db: StorageReader, url: string, timeoutMs = 90_000): Promise<{ text: string } | { error: string }> {
  const rec = await loadRecording(db, url)
  if ('error' in rec) return rec
  const res = await transcribeHebrewDetailed(rec.audio, { timeoutMs, filename: rec.filename, mimeType: rec.mime })
  return res.ok ? { text: res.text } : { error: `התמלול ב-ElevenLabs נכשל (${res.error}). אפשר לנסות שוב או להקליד ידנית.` }
}

// שמות מתוך טקסט התמלול: קודם לפי תבנית ("פלוני בן פלונית"), ואם לא הכול פוענח, פענוח AI.
// אותו פענוח כמו בקליטה האוטומטית של השאלון (namesFromTranscriptText).
export async function namesFromTranscript(text: string, ai = aiParseKvitelEmail): Promise<KvitelLineInput[]> {
  return (await namesFromTranscriptText(text, ai)).lines
}

// ── שאלונים פתוחים: תמלול ב-ElevenLabs והשמות ממנו ──
// שאלון טלפוני שנקלט לפני 10.12 (אז השמות נלקחו מהתמלול השגוי של ידע פון), או שהתמלול שלו נכשל בקליטה.
// רץ כל 15 דקות (instrumentation) ומנתיב ההחלמה (/api/cron/kvitel-recover?step=transcribe).
//  - רק בקשה "לבדיקה" עם הקלטה.
//  - בלי תמלול שמור: מתמללים. עם תמלול שמור (גם מכפתור "תמלול"): השמות ממנו, בלי לתמלל שוב.
//  - השמות מהתמלול מחליפים שורות אוטומטיות (כל שורה שנקלטה נושאת סימון). שורה בלי סימון נערכה ביד
//    במסך (העריכה מנקה את הסימון), ואז לא נוגעים בשורות: נשמר רק התמלול, לעיון ולאישור בכפתור.
//  - בקשה שכבר קיבלה שמות מ-ElevenLabs, או שבתמלול שלה לא זוהה שם, לא מעובדת שוב.
// ⚠️ 10.12: הגרסה הראשונה זיהתה "אוטומטית" רק לפי נוסח סימון אחד, ו-4 בקשות עם סימון של סוכן האחידות
// נשארו עם השמות השגויים של ידע פון ("סול בן משקה").
const ELEVEN_FLAG = /ElevenLabs/
const NO_NAME_NOTE = /לא זוהה שם בתמלול|לא נשמע דיבור/
export interface TranscribeOpenResult { checked: number; transcribed: number; named: number; keptManual: number; failed: number }

type OpenRow = { id: string; recording_url: string; raw_text: string | null; note: string | null; kvitel_request_lines: { id: string; flag_reason: string | null }[] }

export async function transcribeOpenQuestionnaires(db: SupabaseClient, opts: { limit?: number; deadline?: number } = {}): Promise<TranscribeOpenResult> {
  const out: TranscribeOpenResult = { checked: 0, transcribed: 0, named: 0, keptManual: 0, failed: 0 }
  const { data, error } = await db.from('kvitel_requests')
    .select('id, recording_url, raw_text, note, kvitel_request_lines(id, flag_reason)')
    .eq('channel', 'email').eq('status', 'review').not('recording_url', 'is', null)
    .order('submitted_at', { ascending: false }).limit(300)
  if (error) { console.error('[kvitel-transcribe] list failed:', error.message); return out }
  const limit = opts.limit ?? 40
  for (const r of (data ?? []) as unknown as OpenRow[]) {
    if (out.checked >= limit || (opts.deadline && Date.now() > opts.deadline)) break
    const old = r.kvitel_request_lines ?? []
    const manual = old.some(l => !l.flag_reason)
    const stored = transcriptOf(r.raw_text, 'email').trim()
    const hasStored = (r.raw_text ?? '').includes(TRANSCRIPT_MARK)
    if (hasStored && (manual || old.some(l => ELEVEN_FLAG.test(l.flag_reason ?? '')) || (!old.length && NO_NAME_NOTE.test(r.note ?? '')))) continue
    out.checked++
    let text = stored
    if (!hasStored) {
      const res = await transcribeRecording(db, r.recording_url, 60_000)
      if ('error' in res) { out.failed++; console.error('[kvitel-transcribe] failed:', r.id, res.error); continue }
      text = res.text.trim()
      out.transcribed++
    }
    if (text === '(לא נשמע דיבור)') text = ''
    const replace = !manual
    const parsed = text && replace ? await namesFromTranscriptText(text) : { lines: [], flags: [] }
    if (parsed.lines.length) {
      // קודם החדשות ואחר כך מחיקת הישנות: כשל באמצע לא מוחק שמות
      const { error: insErr } = await db.from('kvitel_request_lines').insert(parsed.lines.slice(0, 40).map((l, i) => {
        const flag = ['מתמלול ElevenLabs, לבדוק מול ההקלטה', parsed.flags[i]].filter(Boolean).join(' · ')
        return {
          request_id: r.id, position: i, name: l.name, relation: l.relation, parent_name: l.parentName,
          request_type: l.requestType, request_note: l.requestNote ?? null, flagged: true, flag_reason: flag,
        }
      }))
      if (insErr) { out.failed++; console.error('[kvitel-transcribe] lines insert failed:', r.id, insErr.message); continue }
      if (old.length) await db.from('kvitel_request_lines').delete().in('id', old.map(l => l.id))
      out.named++
    }
    if (!replace) out.keptManual++
    const note = parsed.lines.length ? 'סוג: שאלון טלפוני עם הקלטה · השמות מתמלול ElevenLabs, יש לבדוק מול ההקלטה'
      : !text ? 'סוג: שאלון טלפוני עם הקלטה · לא נשמע דיבור בהקלטה: יש להאזין ולהקליד את השם'
      : replace ? 'סוג: שאלון טלפוני עם הקלטה · לא זוהה שם בתמלול: יש להאזין להקלטה ולהקליד את השם'
      : null
    const patch: Record<string, unknown> = note ? { note } : {}
    if (!hasStored) patch.raw_text = withTranscript(r.raw_text, 'email', text || '(לא נשמע דיבור)')
    if (!Object.keys(patch).length) continue
    const { error: upErr } = await db.from('kvitel_requests').update(patch).eq('id', r.id)
    if (upErr) { out.failed++; console.error('[kvitel-transcribe] update failed:', r.id, upErr.message) }
  }
  return out
}
