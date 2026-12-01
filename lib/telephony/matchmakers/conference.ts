// שלוחת רישום לכנס השדכנים בטכנוליין. נרשם נשמר רק אחרי אישור התקנון (שיחה שנותקה קודם לא נרשמת),
// והמפתח הוא מספר הנייד: אילוץ ייחודיות במסד חוסם כפילות גם בשיחות במקביל.
// ההודעות מושמעות מההקלטות שהועלו בלשונית (VOICES_SETTING_KEY), ובהיעדר הקלטה מהטקסט הזמני.
import { getServiceClient } from '@/lib/apiAuth'
import { normalizePhone } from '../shared/phone'
import { rateLimit } from '@/lib/rateLimit'
import { VOICES_SETTING_KEY, parseVoiceMap } from '@/lib/matchmaker/conferenceVoices'
import type { TlHandler } from '../types'
import { bye, conferenceTurn } from './conferenceTurn'

const TABLE = 'matchmaker_conference_registrations'

export const conference: TlHandler = async ({ phone, params, callId }) => {
  const caller = normalizePhone(phone) ?? ''
  // הגנה מהצפה: עד 200 פניות בשעה למתקשר (שיחה רגילה היא כמה פניות בודדות)
  if (!rateLimit(`mm-conf:${caller || callId || 'anon'}`, 200, 3_600_000)) return bye({}, 'fail')
  const db = getServiceClient()
  if (!db) return bye({}, 'fail')

  // תקלה בטעינת ההקלטות לא מפילה את השיחה: ממשיכים עם הטקסטים הזמניים
  const { data: setting } = await db.from('app_settings').select('value').eq('key', VOICES_SETTING_KEY).maybeSingle()
  const voices = parseVoiceMap(setting?.value)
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
  })
  // 23505 = שיחה מקבילה עם אותו נייד הקדימה אותנו
  if (error?.code === '23505') return bye(voices, 'already')
  if (error) { console.error(`[telephony:matchmakers] save failed callId=${callId}:`, error.message); return bye(voices, 'fail') }
  return turn.result
}
