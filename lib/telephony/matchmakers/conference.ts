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
import { findRegistered, readAttendState, saveAttend } from '@/lib/matchmaker/conferenceAttend'
import { attendFromDigit } from '@/lib/matchmaker/conference'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { TlHandler, TlParams } from '../types'
import { attendTurn, bye, conferenceTurn, type Voices } from './conferenceTurn'

const TABLE = 'matchmaker_conference_registrations'
const NO_VOICES: Voices = { map: {} }

/** ההקלטות של השיחה (תקלה בטעינה = טקסטים זמניים, השיחה לא נופלת). */
export async function loadVoices(db: SupabaseClient, params: TlParams): Promise<Voices> {
  const { data: settings } = await db.from('app_settings').select('key, value').in('key', [VOICES_SETTING_KEY, TL_SETTING_KEY])
  const valueOf = (k: string) => (settings ?? []).find((s: { key: string }) => s.key === k)?.value as string | undefined
  const ext = String(params.PBXextensionId ?? '').trim()
  return { map: parseVoiceMap(valueOf(VOICES_SETTING_KEY)), tl: { state: parseTlState(valueOf(TL_SETTING_KEY)), ext } }
}

/** צעד באישור ההשתתפות של נרשם, ושמירת התשובה כשהוקשה. */
async function attendStep(db: SupabaseClient, regId: string, params: TlParams, voices: Voices, callId: string) {
  const t = attendTurn(params, voices)
  if (t.answer && !(await saveAttend(db, regId, t.answer, 'callback'))) {
    console.error(`[telephony:matchmakers] attend save failed callId=${callId}`)
    return bye(voices, 'fail')
  }
  return t.result
}

/**
 * הקשה מתוך השיחה היוצאת (keysAction → apiUrl). הנייד הוא המספר שאליו התקשרנו.
 * 🔴 הקשה ממספר שאינו נרשם (ניסיון למספר אחר) לא נשמרת, רק מקבלת את התודה.
 */
export const attendKey: TlHandler = async ({ phone, params, callId }) => {
  const db = getServiceClient()
  if (!db) return bye(NO_VOICES, 'fail')
  const voices = await loadVoices(db, params)
  const answer = attendFromDigit(params.digit ?? params.Digit ?? params.key)
  if (!answer) return bye(voices, 'attend_ask')
  const reg = await findRegistered(db, normalizePhone(phone) ?? '')
  if (reg && !(await saveAttend(db, reg.id, answer, 'call'))) return bye(voices, 'fail')
  if (!reg) console.warn(`[telephony:matchmakers] attend key from unregistered number callId=${callId}`)
  // 16.12: ההקלטות הועלו לשלוחת הכינוס, וההקשה מהשיחה היוצאת לא מגיעה ממנה (התודה נשמעה בקול ממוחשב).
  // לכן עוברים לשלוחה הראשית של המערכת, ושם conference משמיע את התודה מהקובץ (attend_done).
  return [{ type: 'goTo', goTo: '/', addParams: { attend_done: answer } }]
}

// 20.12: נרשם שמתקשר לקו עד אחרי תחילת הכינוס שומע את הודעת הכינוס (מקום ושעה) ומנותק.
// פעיל רק כשההקלטה kenes_ann שמורה במפה, ועד 21:00 שעון ישראל.
export const KENES_ANN_UNTIL = Date.parse('2026-12-20T19:00:00Z')
const kenesAnnOn = (voices: Voices) => !!voices.map.kenes_ann && Date.now() < KENES_ANN_UNTIL

// 20.12 בלילה, אחרי הכינוס: הרישום בטלפון נסגר. כל מתקשר שומע "הרישום לכנס נסגר" ומנותק.
// לפתוח שוב = false.
export const conferenceLine = { closed: true }

export const conference: TlHandler = async ({ phone, params, callId }) => {
  const caller = normalizePhone(phone) ?? ''
  // הגנה מהצפה: עד 200 פניות בשעה למתקשר (שיחה רגילה היא כמה פניות בודדות)
  if (!rateLimit(`mm-conf:${caller || callId || 'anon'}`, 200, 3_600_000)) return bye(NO_VOICES, 'fail')
  const db = getServiceClient()
  if (!db) return bye(NO_VOICES, 'fail')

  const voices = await loadVoices(db, params)
  const { map, tl } = voices
  const ext = tl!.ext
  // אחרי הקשה בשיחה היוצאת (attendKey): התשובה כבר נשמרה, כאן רק התודה מההקלטה
  const done = String(params.attend_done ?? '')
  if (done === 'yes' || done === 'no') {
    kickConferenceVoiceSync(ext, pendingUploads(map, tl!.state, ext).length > 0)
    return bye(voices, done === 'yes' ? 'attend_yes' : 'attend_no')
  }
  // יש מה ליצור או להעלות לשלוחה הזו → ברקע (המתקשר הנוכחי שומע טקסט עד שזה מוכן)
  kickConferenceVoiceSync(ext, pendingUploads(map, tl!.state, ext).length > 0 || toGenerate(map, tl!.state).length > 0)
  if (conferenceLine.closed) return bye(voices, 'closed')

  // 16.12 אישור השתתפות: נרשם שמתקשר (אחרי השליחה) שומע את ההודעה ומקיש 1/2, לפני הרישום.
  // מי שלא נרשם, או שמספרו חסוי, ממשיך לרישום כרגיל.
  if (params.enter === undefined) {
    const attendOpen = params.attend !== undefined || (await readAttendState(db).catch(() => ({ open: false }))).open
    const reg = attendOpen ? await findRegistered(db, caller) : null
    if (reg) {
      // 🔴 16.12: אחרי ההקשה בשיחה היוצאת, goTo לא העביר את attend_done, והנרשם שמע את ההודעה שוב.
      // מי שענה בשיחה בשלוש הדקות האחרונות שומע רק את התודה.
      const at = reg.attend_at ? Date.parse(reg.attend_at) : NaN
      if (params.attend === undefined && (reg.attend === 'yes' || reg.attend === 'no') && reg.attend_via === 'call' && Date.now() - at < 3 * 60_000) {
        return bye(voices, reg.attend === 'yes' ? 'attend_yes' : 'attend_no')
      }
      if (params.attend === undefined && kenesAnnOn(voices)) return bye(voices, 'kenes_ann')
      return attendStep(db, reg.id, params, voices, callId)
    }
  }

  const turn = conferenceTurn(params, caller, voices)
  if (!turn.mobile) return turn.result

  // נרשם כבר: לא ממשיכים ולא יוצרים שורה נוספת. אותה שיחה ששולחת שוב את הצעד האחרון מקבלת את תודת הסיום.
  const { data: existing, error: lookupErr } = await db.from(TABLE).select('id, call_id').eq('phone', turn.mobile).maybeSingle()
  if (lookupErr) { console.error(`[telephony:matchmakers] lookup failed callId=${callId}:`, lookupErr.message); return bye(voices, 'fail') }
  if (existing) {
    if (turn.save && callId && existing.call_id === callId) return bye(voices, 'thanks')
    // נרשם שהגיע לכאן בהקשת הנייד (מספר חסוי או נייד אחר): אישור ההשתתפות במקום "נרשמת כבר"
    if (kenesAnnOn(voices)) return bye(voices, 'kenes_ann')
    if ((await readAttendState(db).catch(() => ({ open: false }))).open) return attendStep(db, existing.id, params, voices, callId)
    return bye(voices, 'already')
  }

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
