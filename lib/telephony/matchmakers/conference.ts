// שלוחת רישום לכנס השדכנים בטכנוליין. נרשם נשמר רק אחרי אישור התקנון (שיחה שנותקה קודם לא נרשמת),
// והמפתח הוא מספר הנייד: אילוץ ייחודיות במסד חוסם כפילות גם בשיחות במקביל.
import { getServiceClient } from '@/lib/apiAuth'
import { normalizePhone } from '../shared/phone'
import { rateLimit } from '@/lib/rateLimit'
import { TERMS_SETTING_KEY } from '@/lib/matchmaker/conference'
import { goodbye } from '../modules'
import type { TlHandler } from '../types'
import { ALREADY, THANKS, conferenceTurn, termsFilesFromSetting } from './conferenceTurn'

const TABLE = 'matchmaker_conference_registrations'
const FAIL = 'שגיאת שרת. נא להתקשר שוב מאוחר יותר'

export const conference: TlHandler = async ({ phone, params, callId }) => {
  const caller = normalizePhone(phone) ?? ''
  // הגנה מהצפה: עד 200 פניות בשעה למתקשר (שיחה רגילה היא כמה פניות בודדות)
  if (!rateLimit(`mm-conf:${caller || callId || 'anon'}`, 200, 3_600_000)) return goodbye('נא להתקשר שוב מאוחר יותר')
  const db = getServiceClient()
  if (!db) return goodbye('שגיאת שרת')

  let turn = conferenceTurn(params, caller)
  if (turn.needsTerms) {
    const { data } = await db.from('app_settings').select('value').eq('key', TERMS_SETTING_KEY).maybeSingle()
    turn = conferenceTurn(params, caller, termsFilesFromSetting(data?.value))
  }
  if (!turn.mobile) return turn.result

  // נרשם כבר: לא ממשיכים ולא יוצרים שורה נוספת. אותה שיחה ששולחת שוב את הצעד האחרון מקבלת את תודת הסיום.
  const { data: existing, error: lookupErr } = await db.from(TABLE).select('id, call_id').eq('phone', turn.mobile).maybeSingle()
  if (lookupErr) { console.error(`[telephony:matchmakers] lookup failed callId=${callId}:`, lookupErr.message); return goodbye(FAIL) }
  if (existing) return goodbye(turn.save && callId && existing.call_id === callId ? THANKS : ALREADY)

  if (!turn.save) return turn.result
  const { error } = await db.from(TABLE).insert({
    call_id: callId || null, phone: turn.save.mobile, caller_phone: caller,
    name_audio: turn.save.nameAudio, city_audio: turn.save.cityAudio, terms_accepted_at: new Date().toISOString(),
  })
  // 23505 = שיחה מקבילה עם אותו נייד הקדימה אותנו
  if (error?.code === '23505') return goodbye(ALREADY)
  if (error) { console.error(`[telephony:matchmakers] save failed callId=${callId}:`, error.message); return goodbye(FAIL) }
  return turn.result
}
