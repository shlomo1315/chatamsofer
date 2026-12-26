// קו הקוויטלאך וחלוקת הש"ס, שלוחת webhook אחת (menu):
//   1 — שליחת קוויטל (kvitelLane)
//   2 — חלוקת הש"ס (shasFlow)
//
// 21.12 (שלמה): הקו רץ על מספר הכינוס 023766361 (מערכת 'matchmakers', הרישום לכנס נגמר). שם הפתיחה
// והתפריט מושמעים מקבצים בקול Herzl (אותו מנגנון של קו הכינוס: נוצרים ומועלים לשלוחה ברקע, ועד
// שמוכנים מוקרא הטקסט). המערכת 'kvitel' נשארה רשומה לקו נפרד בעתיד, בלי קבצים.
//
// 🔴 לא לציבור עד שמוכן (16.12): כולם שומעים את התפריט (21.12), אבל כל עוד חלוקת הש"ס סגורה במסך
// הניהול, מי שאינו בודק ומקיש 2 שומע "תיפתח בקרוב" וחוזר לתפריט. גם בודק עובר שוב בדיקת ת"ז (shasFlow).
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/apiAuth'
import { rateLimit } from '@/lib/rateLimit'
import {
  cancelCommitment, cleanPhone, ensureCycle, findLearner, getShasSettings, isAllowed, learnerCommitments,
  registerLearner, takeRange, takenRanges, type ShasCycle,
} from '@/lib/shas/data'
import { logShasEvent } from '@/lib/shas/events'
import { hangup, say } from '../modules'
import type { TelephonySystemId, TlFile, TlHandler, TlParams, TlResponse, TlResult } from '../types'
import { loadVoices } from '../matchmakers/conference'
import { pendingUploads, voiceFiles } from '@/lib/matchmaker/conferenceVoices'
import { LINE_TEXT_TO_ID, type LineVoiceId } from './lineVoice'
import { kickConferenceVoiceSync, toGenerate } from '@/lib/matchmaker/conferenceVoiceSync'
import { kvitelLaneTurn } from './kvitelLane'
import { cityMenu, hearInCall, joinCallAudio, matchCities } from './recordings'
import { findDescendantById } from '@/lib/shas/descendant'
import { shasTurn, type ShasDeps, type ShasState } from './shasFlow'
import { T } from './texts'

export interface LineState {
  /** שם המשתנה של תפריט הפתיחה כבר נשאל */
  topAsked?: boolean
  lane?: 'kv' | 'shas'
  shas?: ShasState
}

const TOP = 'top'
const bye = (...t: string[]): TlResponse[] => [{ type: 'simpleMessage', files: say(...t) }, hangup()]

/** מה מושמע בתפריט הפתיחה: קבצים בקול Herzl כשמוכנים, ואחרת הטקסט. */
export type TopPrompts = { welcome: TlFile[]; menu: TlFile[]; soon: TlFile[] }
export const TEXT_PROMPTS: TopPrompts = { welcome: say(T.welcome), menu: say(T.topMenu), soon: say(T.shasSoon) }

/** טהור: תפריט הפתיחה. מחזיר את המסלול שנבחר, או את השאלה. */
export function topTurn(state: LineState, params: TlParams, shasOpenForCaller: boolean, p: TopPrompts = TEXT_PROMPTS):
  { state: LineState; lane?: 'kv' | 'shas'; result?: TlResult } {
  if (state.lane) return { state, lane: state.lane }
  const a = String(params[TOP] ?? '').trim()
  if (state.topAsked && a === '1') return { state: { ...state, lane: 'kv' }, lane: 'kv' }
  if (state.topAsked && a === '2') {
    if (!shasOpenForCaller) return { state, result: menuTop([...p.soon, ...p.menu]) }
    return { state: { ...state, lane: 'shas', shas: { seq: 0, tries: 0 } }, lane: 'shas' }
  }
  if (state.topAsked && a && a !== 'ERROR') return { state, result: menuTop(p.menu) }
  if (state.topAsked && a === 'ERROR') return { state, result: bye(T.noAnswer) }
  return { state: { ...state, topAsked: true }, result: menuTop([...p.welcome, ...p.menu]) }
}

const menuTop = (files: TlFile[]): TlResponse => ({
  type: 'simpleMenu', name: TOP, enabledKeys: '1,2', times: 2, timeout: 8, errorReturn: 'ERROR', files,
})

/** המערכת שעל מספר הכינוס — רק בה יש קבצים בקול Herzl. */
const VOICED: TelephonySystemId = 'matchmakers'

/** טהור: כל פריט טקסט שזהה להודעה קבועה (lineVoice) מוחלף במה ש-files מחזיר; השאר נשאר. */
export function applyLineVoice(result: TlResult, files: (id: LineVoiceId, text: string) => TlFile[]): TlResult {
  const one = (r: TlResponse): TlResponse => {
    if (!('files' in r) || !Array.isArray(r.files)) return r
    return {
      ...r,
      files: r.files.flatMap((f) => {
        const id = 'text' in f ? LINE_TEXT_TO_ID.get(f.text) : undefined
        return id ? files(id, (f as { text: string }).text) : [f]
      }),
    } as TlResponse
  }
  return Array.isArray(result) ? result.map(one) : one(result)
}

/**
 * 21.12: במספר הכינוס כל הודעה קבועה מושמעת מקובץ בקול Herzl, כשכבר נוצר והועלה לשלוחה הזו;
 * עד אז (ובכל תקלה) הטקסט נשאר. חסר משהו → יצירה והעלאה ברקע, כמו בקו הכינוס.
 */
async function voiced(db: SupabaseClient, system: TelephonySystemId, params: TlParams, result: TlResult): Promise<TlResult> {
  if (system !== VOICED) return result
  try {
    const { map, tl } = await loadVoices(db, params)
    if (tl) kickConferenceVoiceSync(tl.ext, pendingUploads(map, tl.state, tl.ext).length > 0 || toGenerate(map, tl.state).length > 0)
    return applyLineVoice(result, (id, text) => voiceFiles(map, id, text, tl))
  } catch {
    return result
  }
}

// ── מצב השיחה ──

async function loadState(db: SupabaseClient, callId: string): Promise<LineState> {
  const { data } = await db.from('shas_call_sessions').select('state').eq('call_id', callId).maybeSingle()
  if (!data) {
    // ניקוי מצבי שיחה ישנים (פעם בשיחה חדשה — זול, עם אינדקס על המפתח)
    void db.from('shas_call_sessions').delete().lt('updated_at', new Date(Date.now() - 86_400_000).toISOString())
      .then(({ error }) => { if (error) console.warn('[tl-kvitel] ניקוי מצבי שיחה נכשל:', error.message) })
  }
  return (data?.state as LineState) ?? {}
}

async function saveState(db: SupabaseClient, callId: string, state: LineState) {
  const { error } = await db.from('shas_call_sessions')
    .upsert({ call_id: callId, state, updated_at: new Date().toISOString() }, { onConflict: 'call_id' })
  if (error) console.error('[tl-kvitel] שמירת מצב השיחה נכשלה:', error.message)
}

function shasDeps(db: SupabaseClient, callId: string, caller: string, system: TelephonySystemId): ShasDeps {
  let cycle: Promise<ShasCycle | null> | null = null
  return {
    settings: () => getShasSettings(db),
    findLearner: (id) => findLearner(db, id),
    register: (input) => registerLearner(db, input),
    cycle: () => (cycle ??= ensureCycle(db)),
    commitments: (learnerId, cycleId) => learnerCommitments(db, learnerId, cycleId),
    taken: (c, tractate) => takenRanges(db, c, tractate),
    take: (a) => takeRange(db, { ...a, source: 'phone' }),
    cancel: (id, learnerId) => cancelCommitment(db, { id, by: 'טלפון', source: 'phone', learnerId }),
    hear: (rec, kind, take) => hearInCall(db, callId, rec, kind, take, system),
    matchCities: (text) => matchCities(db, text),
    cityMenu: () => cityMenu(db),
    findDescendant: (id) => findDescendantById(db, id),
    joinAudio: (paths) => joinCallAudio(db, callId, paths),
    logCall: (learnerId, info) => logShasEvent(db, { learnerId, kind: 'call', source: 'phone', details: { callId, phone: caller || null, isNew: info.isNew } }),
    noteConflict: (learnerId, tractate, from, to) => logShasEvent(db, { learnerId, kind: 'taken_conflict', source: 'phone', details: { tractate, from, to } }),
  }
}

export const kvitelLine: TlHandler = async ({ system, phone: rawPhone, params, callId }) => {
  const caller = cleanPhone(rawPhone)
  if (!rateLimit(`tl-kvitel:${caller || callId || 'anon'}`, 300, 3_600_000)) return bye(T.error)
  const db = getServiceClient()
  if (!db) return bye(T.error)
  if (!callId) return bye(T.error)

  const state = await loadState(db, callId)
  let shasOpen = !!state.lane
  if (!state.lane) {
    const settings = await getShasSettings(db)
    shasOpen = isAllowed(settings, { phone: caller })
  }
  const top = topTurn(state, params, shasOpen)
  if (top.result) { await saveState(db, callId, top.state); return voiced(db, system, params, top.result) }

  if (top.lane === 'kv') {
    if (!state.lane) await saveState(db, callId, top.state)
    return voiced(db, system, params, await kvitelLaneTurn(db, params, rawPhone, callId, system))
  }

  const out = await shasTurn(top.state.shas ?? { seq: 0, tries: 0 }, params, { callerPhone: caller, callId }, shasDeps(db, callId, caller, system))
  await saveState(db, callId, { ...top.state, shas: out.state })
  return voiced(db, system, params, out.result)
}
