// קו הקוויטלאך וחלוקת הש"ס — מערכת טכנוליין נפרדת ('kvitel'), שלוחת webhook אחת (menu):
//   1 — שליחת קוויטל (kvitelLane)
//   2 — חלוקת הש"ס (shasFlow)
//
// 🔴 לא לציבור עד שמוכן (החלטת שלמה 16.12): כל עוד חלוקת הש"ס סגורה במסך הניהול, מתקשר שאינו
// ברשימת הבודקים לא שומע בכלל את מקש 2 — הוא נכנס ישר לקוויטל. בודק (לפי הטלפון) שומע את התפריט.
// גם אחרי מקש 2, הת"ז נבדקת שוב מול רשימת הבודקים (shasFlow, שלב id).
import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/apiAuth'
import { rateLimit } from '@/lib/rateLimit'
import {
  cancelCommitment, cleanPhone, ensureCycle, findLearner, getShasSettings, isAllowed, learnerCommitments,
  registerLearner, takeRange, takenRanges, type ShasCycle,
} from '@/lib/shas/data'
import { logShasEvent } from '@/lib/shas/events'
import { hangup, say } from '../modules'
import type { TlHandler, TlParams, TlResponse, TlResult } from '../types'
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

/** טהור: תפריט הפתיחה. מחזיר את המסלול שנבחר, או את השאלה. */
export function topTurn(state: LineState, params: TlParams, shasOpenForCaller: boolean):
  { state: LineState; lane?: 'kv' | 'shas'; result?: TlResult } {
  if (state.lane) return { state, lane: state.lane }
  if (!shasOpenForCaller) return { state: { ...state, lane: 'kv' }, lane: 'kv' }
  const a = String(params[TOP] ?? '').trim()
  if (state.topAsked && a === '1') return { state: { ...state, lane: 'kv' }, lane: 'kv' }
  if (state.topAsked && a === '2') return { state: { ...state, lane: 'shas', shas: { seq: 0, tries: 0 } }, lane: 'shas' }
  if (state.topAsked && a && a !== 'ERROR') return { state, result: menuTop([]) }
  if (state.topAsked && a === 'ERROR') return { state, result: bye(T.noAnswer) }
  return { state: { ...state, topAsked: true }, result: menuTop([T.welcome]) }
}

const menuTop = (lead: string[]): TlResponse => ({
  type: 'simpleMenu', name: TOP, enabledKeys: '1,2', times: 2, timeout: 8, errorReturn: 'ERROR', files: say(...lead, T.topMenu),
})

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

function shasDeps(db: SupabaseClient, callId: string, caller: string): ShasDeps {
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
    hear: (rec, kind, take) => hearInCall(db, callId, rec, kind, take),
    matchCity: (text) => matchCityName(db, text),
    logCall: (learnerId, info) => logShasEvent(db, { learnerId, kind: 'call', source: 'phone', details: { callId, phone: caller || null, isNew: info.isNew } }),
    noteConflict: (learnerId, tractate, from, to) => logShasEvent(db, { learnerId, kind: 'taken_conflict', source: 'phone', details: { tractate, from, to } }),
  }
}

export const kvitelLine: TlHandler = async ({ phone: rawPhone, params, callId }) => {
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
  if (top.result) { await saveState(db, callId, top.state); return top.result }

  if (top.lane === 'kv') {
    if (!state.lane) await saveState(db, callId, top.state)
    return kvitelLaneTurn(db, params, rawPhone, callId)
  }

  const out = await shasTurn(top.state.shas ?? { seq: 0, tries: 0 }, params, { callerPhone: caller, callId }, shasDeps(db, callId, caller))
  await saveState(db, callId, { ...top.state, shas: out.state })
  return out.result
}
