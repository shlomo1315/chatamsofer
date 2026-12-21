// קו הקוויטלאך, מקש 1: שליחת קוויטל. אותה זרימה כמו בשלוחה הישנה (kvitelTurn): שמות שמורים
// לפי הטלפון — 1 לשליחתם, 2 להקלטה חדשה. ההבדל: ההקלטה מורדת מטכנוליין ונשמרת אצלנו,
// מתומללת, והשמות מהתמלול נכנסים לבקשה "לבדיקה" במסך הקוויטלאך (בשלוחה הישנה ההקלטה נשארה
// בטכנוליין ואי אפשר היה לתמלל אותה).
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizePhone, type KvitelLineInput } from '@/lib/kvitel'
import { ingestKvitel } from '@/lib/kvitelIngest'
import { KV_REC, MAX_SPOKEN } from '@/lib/kvitelPhone'
import { transcribeHebrewDetailed } from '@/lib/elevenStt'
import { kvitelTurn } from '../main/kvitel'
import type { TelephonySystemId, TlParams, TlResult } from '../types'
import { downloadKvitelLineFile, storeAudio } from './recordings'

const TRANSCRIBED_FLAG = 'מתמלול ElevenLabs, לבדוק מול ההקלטה'

async function savedNames(db: SupabaseClient, phone: string | null): Promise<KvitelLineInput[]> {
  if (!phone) return []
  const { data: requester } = await db.from('kvitel_requesters').select('id').eq('phone', phone).maybeSingle()
  if (!requester) return []
  const { data } = await db.from('kvitel_saved_names')
    .select('name, relation, parent_name, request_type, request_note')
    .eq('requester_id', requester.id).order('last_used_at', { ascending: false }).limit(MAX_SPOKEN)
  return (data ?? []).map((r) => ({
    name: r.name, relation: r.relation, parentName: r.parent_name, requestType: r.request_type, requestNote: r.request_note,
  }))
}

/**
 * הקלטה חדשה: הבקשה נשמרת מיד ("לבדיקה", בלי שמות) — עוד בתוך השיחה, כדי שאף הקלטה לא תאבד
 * גם אם השרת מתחלף באמצע (פריסה). אחר כך, ברקע: הורדה, עותק בדלי, תמלול ושמות — והבקשה מתעדכנת.
 * כל כשל ברקע משאיר את הבקשה עם הערה ברורה, והמזכירות תאזין ותקליד.
 */
export async function saveKvitelRecording(db: SupabaseClient, a: { callId: string; phone: string | null; fileId?: string; path?: string }): Promise<string | null> {
  const res = await ingestKvitel(db, {
    channel: 'phone', status: 'review', phone: a.phone, lines: [],
    recordingUrl: `technoline:${a.fileId || a.path || ''}`, sourceRef: a.callId || null,
    note: 'הוקלט בקו הקוויטלאך · ההקלטה בעיבוד (הורדה ותמלול)',
  })
  if (!res.ok) { console.error('[tl-kvitel] שמירת קוויטל נכשלה:', res.error); return null }
  return res.duplicate ? null : res.requestId
}

export async function processKvitelRecording(db: SupabaseClient, requestId: string, a: { callId: string; fileId?: string; system?: TelephonySystemId }) {
  let audio: ArrayBuffer | null = null
  for (let i = 0; i < 3 && !audio; i++) audio = await downloadKvitelLineFile(a.fileId, 20_000, a.system ?? 'kvitel')
  const key = audio ? await storeAudio(db, `kvitel/phone/${a.callId.replace(/[^\w-]/g, '') || requestId}.mp3`, audio) : null
  let text = ''
  let sttFailed = !audio
  if (audio) {
    const r = await transcribeHebrewDetailed(audio, { timeoutMs: 60_000, filename: 'kvitel.mp3', mimeType: 'audio/mpeg' })
    if (r.ok) text = r.text
    else sttFailed = true
  }
  let lines: KvitelLineInput[] = []
  let flags: (string | null)[] = []
  if (text) {
    // ⚠️ import דינמי: kvitelEmail גדול ומושך את כל פענוח המייל — רק כשיש מה לפענח
    const { namesFromTranscriptText } = await import('@/lib/kvitelEmail')
    const parsed = await namesFromTranscriptText(text).catch(() => ({ lines: [] as KvitelLineInput[], flags: [] as (string | null)[] }))
    lines = parsed.lines.slice(0, 40)
    flags = lines.map((_, i) => [TRANSCRIBED_FLAG, parsed.flags[i]].filter(Boolean).join(' · '))
  }
  if (lines.length) {
    const { error } = await db.from('kvitel_request_lines').insert(lines.map((l, i) => ({
      request_id: requestId, position: i, name: l.name, relation: l.relation, parent_name: l.parentName,
      request_type: l.requestType, request_note: l.requestNote ?? null, flagged: true, flag_reason: flags[i],
    })))
    if (error) { console.error('[tl-kvitel] שמירת השמות נכשלה:', requestId, error.message); lines = [] }
  }
  const note = lines.length ? 'הוקלט בקו הקוויטלאך · השמות מתמלול ElevenLabs, יש לבדוק מול ההקלטה'
    : !audio ? 'הוקלט בקו הקוויטלאך · ההקלטה לא הורדה מטכנוליין, יש להאזין לה שם'
    : sttFailed ? 'הוקלט בקו הקוויטלאך · התמלול נכשל: יש להאזין להקלטה ולהקליד את השמות'
    : 'הוקלט בקו הקוויטלאך · לא זוהו שמות בתמלול: יש להאזין להקלטה ולהקליד'
  const patch: Record<string, unknown> = { note }
  if (key) patch.recording_url = key
  if (text) patch.raw_text = text
  const { error } = await db.from('kvitel_requests').update(patch).eq('id', requestId)
  if (error) console.error('[tl-kvitel] עדכון הבקשה נכשל:', requestId, error.message)
}

/** צעד אחד במסלול הקוויטל. */
export async function kvitelLaneTurn(db: SupabaseClient, params: TlParams, rawPhone: string, callId: string, system: TelephonySystemId = 'kvitel'): Promise<TlResult> {
  const phone = normalizePhone(rawPhone)
  const saved = await savedNames(db, phone)
  const turn = kvitelTurn(params, saved)
  if (turn.action?.kind === 'saved') {
    const res = await ingestKvitel(db, { channel: 'phone', phone, lines: saved, sourceRef: callId || null, note: 'אושרו בקו הקוויטלאך השמות השמורים' })
    if (!res.ok) console.error('[tl-kvitel] שמירה נכשלה:', res.error)
  } else if (turn.action?.kind === 'recording') {
    const fileId = String(params[`FILEID_${KV_REC}`] ?? '').trim() || undefined
    const requestId = await saveKvitelRecording(db, { callId, phone, fileId, path: turn.action.path })
    // ⚠️ ברקע: המתקשר שומע "נקלטו" מיד, ולא ממתין להורדה ולתמלול
    if (requestId) {
      void processKvitelRecording(db, requestId, { callId, fileId, system })
        .catch((e) => console.error('[tl-kvitel] עיבוד הקלטה נכשל:', e instanceof Error ? e.message : e))
    }
  }
  return turn.result
}
