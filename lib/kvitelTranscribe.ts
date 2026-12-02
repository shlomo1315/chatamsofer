import type { SupabaseClient } from '@supabase/supabase-js'
import { storagePath } from '@/lib/docUrl'
import { transcribeHebrew } from '@/lib/elevenStt'
import { aiParseKvitelEmail, parseKvitelEmailText } from '@/lib/kvitelEmail'
import type { KvitelLineInput } from '@/lib/kvitel'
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

export async function transcribeRecording(db: StorageReader, url: string): Promise<{ text: string } | { error: string }> {
  const rec = await loadRecording(db, url)
  if ('error' in rec) return rec
  const text = await transcribeHebrew(rec.audio, { timeoutMs: 90_000, filename: rec.filename, mimeType: rec.mime })
  return text ? { text } : { error: 'התמלול ב-ElevenLabs נכשל. אפשר לנסות שוב או להקליד ידנית.' }
}

// שמות מתוך טקסט התמלול: קודם לפי תבנית ("פלוני בן פלונית"), ואם לא נמצא כלום, פענוח AI.
export async function namesFromTranscript(text: string, ai = aiParseKvitelEmail): Promise<KvitelLineInput[]> {
  const parsed = parseKvitelEmailText('', text)
  if (parsed.lines.length && !parsed.leftover.length) return parsed.lines
  const res = await ai('תמלול הקלטה', text).catch(() => null)
  return res?.lines.length ? res.lines : parsed.lines
}
