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
import { msg, type Voices } from '../matchmakers/conferenceTurn'
import { pendingUploads } from '@/lib/matchmaker/conferenceVoices'
import { kickConferenceVoiceSync, toGenerate } from '@/lib/matchmaker/conferenceVoiceSync'
import { kvitelLaneTurn } from './kvitelLane'
import { hearInCall, matchCityName } from './recordings'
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

/** הקבצים לתפריט, והפעלת יצירה/העלאה ברקע כשחסר משהו (כמו בקו הכינוס). תקלה = טקסט. */
async function topPrompts(db: SupabaseClient, system: TelephonySystemId, params: TlParams): Promise<TopPrompts> {
  if (system !== VOICED) return TEXT_PROMPTS
  try {
    const voices: Voices = await loadVoices(db, params)
    const { map, tl } = voices
    if (tl) kickConferenceVoiceSync(tl.ext, pendingUploads(map, tl.state, tl.ext).length > 0 || toGenerate(map, tl.state).length > 0)
    const pick = (id: 'line_welcome' | 'line_menu' | 'line_shas_soon', text: string) => {
      const f = msg(voices, id)
      return f.length && 'fileName' in f[0] ? f : say(text)
    }
    return { welcome: pick('line_welcome', T.welcome), menu: pick('line_menu', T.topMenu), soon: pick('line_shas_soon', T.shasSoon) }
  } catch {
    return TEXT_PROMPTS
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
    matchCity: (text) => matchCityName(db, text),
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
  // הקבצים נטענים רק כשעוד בתפריט הפתיחה (לא בכל צעד של קוויטל או ש"ס)
  const prompts = state.lane ? TEXT_PROMPTS : await topPrompts(db, system, params)
  const top = topTurn(state, params, shasOpen, prompts)
  if (top.result) { await saveState(db, callId, top.state); return top.result }

  if (top.lane === 'kv') {
    if (!state.lane) await saveState(db, callId, top.state)
    return kvitelLaneTurn(db, params, rawPhone, callId, system)
  }

  const out = await shasTurn(top.state.shas ?? { seq: 0, tries: 0 }, params, { callerPhone: caller, callId }, shasDeps(db, callId, caller, system))
  await saveState(db, callId, { ...top.state, shas: out.state })
  return out.result
}
