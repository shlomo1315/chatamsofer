// שלוחת רישום לכנס השדכנים בטכנוליין. נרשם נשמר רק אחרי אישור התקנון (שיחה שנותקה קודם לא נרשמת),
// והמפתח הוא מספר הנייד: אילוץ ייחודיות במסד חוסם כפילות גם בשיחות במקביל.
// ההודעות מושמעות מההקלטות שהועלו לטכנוליין (fileName), ובהיעדרן מהטקסט הזמני.
// 🔴 2.12: לא fileLink — קישור חיצוני שתק בשיחה. ראו lib/matchmaker/conferenceVoiceSync.
import { getServiceClient } from '@/lib/apiAuth'
import { normalizePhone } from '../shared/phone'
import { rateLimit } from '@/lib/rateLimit'
import {
  TL_SETTING_KEY, VOICES_SETTING_KEY, parseTlState, parseVoiceMap, pendingUploads,
} from '@/lib/matchmaker/conferenceVoices'
import { kickConferenceVoiceSync, toGenerate } from '@/lib/matchmaker/conferenceVoiceSync'
import { kickConferenceTranscribe } from '@/lib/matchmaker/conferenceTranscribe'
import type { TlHandler } from '../types'
import { bye, conferenceTurn, type Voices } from './conferenceTurn'

const TABLE = 'matchmaker_conference_registrations'
const NO_VOICES: Voices = { map: {} }

export const conference: TlHandler = async ({ phone, params, callId }) => {
  const caller = normalizePhone(phone) ?? ''
  // הגנה מהצפה: עד 200 פניות בשעה למתקשר (שיחה רגילה היא כמה פניות בודדות)
  if (!rateLimit(`mm-conf:${caller || callId || 'anon'}`, 200, 3_600_000)) return bye(NO_VOICES, 'fail')
  const db = getServiceClient()
  if (!db) return bye(NO_VOICES, 'fail')

  // תקלה בטעינת ההקלטות לא מפילה את השיחה: ממשיכים עם הטקסטים הזמניים
  const { data: settings } = await db.from('app_settings').select('key, value').in('key', [VOICES_SETTING_KEY, TL_SETTING_KEY])
  const valueOf = (k: string) => (settings ?? []).find((s: { key: string }) => s.key === k)?.value as string | undefined
  const map = parseVoiceMap(valueOf(VOICES_SETTING_KEY))
  const state = parseTlState(valueOf(TL_SETTING_KEY))
  const ext = String(params.PBXextensionId ?? '').trim()
  const voices: Voices = { map, tl: { state, ext } }
  // יש מה ליצור או להעלות לשלוחה הזו → ברקע (המתקשר הנוכחי שומע טקסט עד שזה מוכן)
  kickConferenceVoiceSync(ext, pendingUploads(map, state, ext).length > 0 || toGenerate(map, state).length > 0)

  const turn = conferenceTurn(params, caller, voices)
  if (!turn.mobile) return turn.result

  // נרשם כבר: לא ממשיכים ולא יוצרים שורה נוספת. אותה שיחה ששולחת שוב את הצעד האחרון מקבלת את תודת הסיום.
  const { data: existing, error: lookupErr } = await db.from(TABLE).select('id, call_id').eq('phone', turn.mobile).maybeSingle()
  if (lookupErr) { console.error(`[telephony:matchmakers] lookup failed callId=${callId}:`, lookupErr.message); return bye(voices, 'fail') }
  if (existing) return bye(voices, turn.save && callId && existing.call_id === callId ? 'thanks' : 'already')

  if (!turn.save) return turn.result
  const { error } = await db.from(TABLE).insert({
    call_id: callId || null, phone: turn.save.mobile, caller_phone: caller,
    name_audio: turn.save.nameAudio, city_audio: turn.save.cityAudio, terms_accepted_at: new Date().toISOString(),
    name_file_id: turn.save.nameFileId, city_file_id: turn.save.cityFileId,
  })
  // 23505 = שיחה מקבילה עם אותו נייד הקדימה אותנו
  if (error?.code === '23505') return bye(voices, 'already')
  if (error) { console.error(`[telephony:matchmakers] save failed callId=${callId}:`, error.message); return bye(voices, 'fail') }
  // תמלול השם והעיר ב-ElevenLabs ברקע — המתקשר לא ממתין
  kickConferenceTranscribe()
  return turn.result
}
