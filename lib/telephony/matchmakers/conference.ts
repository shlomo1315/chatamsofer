// שלוחת רישום לכנס השדכנים בטכנוליין: השאלות מהטבלה, והתשובות נשמרות בכל צעד (גם אם המתקשר מתנתק באמצע).
import { getServiceClient } from '@/lib/apiAuth'
import { normalizePhone } from '../shared/phone'
import { rateLimit } from '@/lib/rateLimit'
import { goodbye } from '../modules'
import type { TlHandler } from '../types'
import { conferenceTurn, type ConferenceQuestion } from './conferenceTurn'

export const conference: TlHandler = async ({ phone, params, callId }) => {
  // הגנה מהצפה: עד 200 פניות בשעה למתקשר (שיחה רגילה היא כמה פניות בודדות)
  if (!rateLimit(`mm-conf:${normalizePhone(phone) || callId || 'anon'}`, 200, 3_600_000)) return goodbye('נא להתקשר שוב מאוחר יותר')
  const db = getServiceClient()
  if (!db) return goodbye('שגיאת שרת')
  const { data, error } = await db.from('matchmaker_conference_questions')
    .select('id, seq, text, kind, max_digits, min_digits').eq('active', true)
    .order('position').order('seq').limit(50)
  if (error) { console.error(`[telephony:matchmakers] questions failed callId=${callId}:`, error.message); return goodbye('שגיאת שרת. נא להתקשר שוב מאוחר יותר') }

  const turn = conferenceTurn(params, (data ?? []) as ConferenceQuestion[])
  if (Object.keys(turn.answers).length > 0) {
    const row = {
      call_id: callId || null, phone: normalizePhone(phone) ?? phone ?? '', answers: turn.answers,
      completed: turn.done, updated_at: new Date().toISOString(),
    }
    const { error: e } = callId
      ? await db.from('matchmaker_conference_registrations').upsert(row, { onConflict: 'call_id' })
      : await db.from('matchmaker_conference_registrations').insert(row)
    if (e) { console.error(`[telephony:matchmakers] save failed callId=${callId}:`, e.message); return goodbye('שגיאת שרת. נא להתקשר שוב מאוחר יותר') }
  }
  return turn.result
}
