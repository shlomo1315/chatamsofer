// קו הקוויטלאך, מקש 1: שליחת קוויטל. שמות שמורים לפי הטלפון — 1 לשליחתם, 2 להקלטה חדשה.
// ההקלטה מורדת מטכנוליין ונשמרת אצלנו, מתומללת, והשמות מהתמלול נכנסים לבקשה "לבדיקה" במסך הקוויטלאך.
//
// 21.12 (שלמה) — שונה מהשלוחה במערכת הראשית (kvitelTurn):
// • בלי "שלום, כאן קוויטלאך..." — הפתיחה של הקו כבר בירכה.
// • בלי אישור ההקלטה של טכנוליין (קול אחר): אחרי ההקלטה שלנו "לשליחה 1, להקלטה מחדש 2", עד 3 הקלטות.
//   כל הקלטה נשמרת מיד (שום דבר לא אובד גם בניתוק); הקלטה מחדש מבטלת את הקודמת.
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatLine, normalizePhone, type KvitelLineInput } from '@/lib/kvitel'
import { ingestKvitel } from '@/lib/kvitelIngest'
import { KV_CONFIRM, KV_REC, MAX_SPOKEN } from '@/lib/kvitelPhone'
import { transcribeHebrewDetailed } from '@/lib/elevenStt'
import { KV_TEXTS } from '../main/kvitelTexts'
import { goodbye, menu, say } from '../modules'
import type { TelephonySystemId, TlParams, TlResponse, TlResult } from '../types'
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

/** עד כמה הקלטות בשיחה אחת (הראשונה ועוד שתיים מחדש). */
export const MAX_REC_TAKES = 3
// 🔴 ה-REQUEST מצטבר לאורך השיחה: לכל הקלטה ולכל אישור שם משתנה משלו, אחרת תשובה ישנה נקראת שוב.
export const recName = (take: number) => (take === 1 ? KV_REC : `${KV_REC}${take}`)
export const okName = (take: number) => `kv_ok${take}`
/** מזהה המקור של ההקלטה בבקשה: השיחה, ובהקלטה מחדש גם מספר ההקלטה (אחרת נחשבת כפולה). */
export const recRef = (callId: string, take: number) => (take === 1 ? callId : `${callId}#${take}`)

export type LineKvAction =
  | { kind: 'saved' }
  | { kind: 'recording'; take: number; path: string; fileId?: string }
  | { kind: 'redo'; take: number }
  | null

const recordStep = (take: number): TlResponse => ({
  type: 'record', name: recName(take), max: 120, min: 2, confirm: 'no', maskLog: true, files: say(KV_TEXTS.record),
})

/** טהור: צעד במסלול הקוויטל של הקו — מה לומר ומה לעשות. */
export function lineKvitelTurn(p: TlParams, saved: KvitelLineInput[]): { result: TlResult; action: LineKvAction } {
  const recOf = (take: number) => String(p[`PATH_${recName(take)}`] ?? p[recName(take)] ?? '').trim()
  let take = 0
  for (let i = MAX_REC_TAKES; i >= 1 && !take; i--) if (recOf(i)) take = i
  if (take) {
    const ok = String(p[okName(take)] ?? '').trim()
    if (!ok) {
      const fileId = String(p[`FILEID_${recName(take)}`] ?? '').trim() || undefined
      return {
        result: menu(okName(take), ['1', '2'], say(KV_TEXTS.recConfirm), { times: 2, timeout: 8 }),
        action: { kind: 'recording', take, path: recOf(take), fileId },
      }
    }
    if (ok === '2' && take < MAX_REC_TAKES) return { result: recordStep(take + 1), action: { kind: 'redo', take } }
    // 1, בלי הקשה, או 2 אחרי ההקלטה האחרונה — ההקלטה כבר שמורה
    return { result: goodbye(KV_TEXTS.recDone), action: null }
  }
  const confirm = String(p[KV_CONFIRM] ?? '').trim()
  if (confirm === '1' && saved.length) return { result: goodbye(KV_TEXTS.savedDone), action: { kind: 'saved' } }
  if (confirm === '2' || !saved.length) return { result: recordStep(1), action: null }
  return {
    result: menu(KV_CONFIRM, ['1', '2'], say(KV_TEXTS.prevPlain, ...saved.slice(0, MAX_SPOKEN).map(formatLine), KV_TEXTS.savedMenu)),
    action: null,
  }
}

/** הקלטה שהוחלפה בהקלטה מחדש באותה שיחה — מבוטלת (אחרי שהחדשה נשמרה), כדי שלא תודפס פעמיים. */
async function cancelRedone(db: SupabaseClient, callId: string, take: number) {
  const { error } = await db.from('kvitel_requests')
    .update({ status: 'cancelled', note: 'הוקלט מחדש באותה שיחה — ההקלטה הבאה היא הקובעת' })
    .eq('channel', 'phone').eq('source_ref', recRef(callId, take)).eq('status', 'review')
  if (error) console.error('[tl-kvitel] ביטול ההקלטה הקודמת נכשל:', error.message)
}

/** צעד אחד במסלול הקוויטל. */
export async function kvitelLaneTurn(db: SupabaseClient, params: TlParams, rawPhone: string, callId: string, system: TelephonySystemId = 'kvitel'): Promise<TlResult> {
  const phone = normalizePhone(rawPhone)
  const saved = await savedNames(db, phone)
  const turn = lineKvitelTurn(params, saved)
  const act = turn.action
  if (act?.kind === 'saved') {
    const res = await ingestKvitel(db, { channel: 'phone', phone, lines: saved, sourceRef: callId || null, note: 'אושרו בקו הקוויטלאך השמות השמורים' })
    if (!res.ok) console.error('[tl-kvitel] שמירה נכשלה:', res.error)
  } else if (act?.kind === 'recording') {
    // נשמרת מיד, עוד לפני שהמתקשר אישר — כך גם ניתוק באמצע לא מאבד את ההקלטה
    const ref = recRef(callId, act.take)
    const requestId = await saveKvitelRecording(db, { callId: ref, phone, fileId: act.fileId, path: act.path })
    // ⚠️ ברקע: המתקשר ממשיך מיד, ולא ממתין להורדה ולתמלול
    if (requestId) {
      void processKvitelRecording(db, requestId, { callId: ref.replace('#', '-'), fileId: act.fileId, system })
        .catch((e) => console.error('[tl-kvitel] עיבוד הקלטה נכשל:', e instanceof Error ? e.message : e))
    }
    // הקלטה מחדש: הקודמת מתבטלת רק עכשיו, כשהחדשה כבר שמורה (ניתוק לפני ההקלטה החדשה משאיר את הקודמת)
    if (requestId && act.take > 1) await cancelRedone(db, callId, act.take - 1)
  }
  return turn.result
}
