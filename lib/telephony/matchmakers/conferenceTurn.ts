// רישום לכנס השדכנים בטלפון — לוגיקה טהורה (בלי מסד). הזרימה קבועה, וכל פנייה היא צעד אחד:
// כניסה (1 לרישום) ← נייד (הקשה, # = הנייד שממנו התקשרו) ← שם (הקלטה) ← עיר (הקלטה) ← תקנון (1 לאישור)
// ← אישור צינתוקים (1 לאישור) ← שמירה.
// השלב הבא הוא הראשון שעוד אין לו תשובה ב-REQUEST המצטבר. שורה נשמרת רק אחרי שני האישורים.
// 15.12: בכניסה לקו מקישים 1 לרישום. עד אז ה-1 נקלט כספרה הראשונה של הנייד.
// 14.12: אישור הצינתוקים חובה, כמו באתר: מיקום הכינוס וזמנו נמסרים בצינתוק ובהודעה קולית.
// כל הודעה מושמעת מההקלטה ששלמה העלה (VoiceMap), ואם אין, מהטקסט הזמני.
import { hangup } from '../modules'
import { voiceFiles, type TlVoiceState, type VoiceId, type VoiceMap } from '@/lib/matchmaker/conferenceVoices'
import type { TlFile, TlParams, TlResponse, TlResult } from '../types'

export const INTRO = 'שלום וברכה, הינכם מועברים לרישום.'
export const ENTER = 'לכניסה לרישום הקישו 1.'
export const NOT_ENTERED = 'לא נבחרה כניסה לרישום. שלום'
export const ASK_MOBILE = 'הזן מספר נייד וסולמית לסיום, או הקש סולמית לשמירת הנייד שממנו התקשרתם כעת.'
export const BAD_MOBILE = 'מספר הנייד שהוזן אינו תקין. יש להזין עשר ספרות שמתחילות ב-05.'
export const NO_CALLER = 'לא הצלחנו לזהות את הנייד שממנו התקשרתם.'
export const GIVE_UP = 'לא הצלחנו לקלוט מספר נייד תקין. נא להתקשר שוב. שלום'
export const ASK_NAME = 'הקלט בקול ברור שם משפחה ופרטי, ולסיום סולמית.'
export const ASK_CITY = 'הקלט בקול ברור את עיר המגורים שלכם, ולסיום סולמית.'
export const TERMS_DEFAULT = 'כאן יוקרא תקנון הכנס.'
export const TERMS_CONFIRM = 'לאישור התקנון הקישו 1.'
export const NOT_APPROVED = 'התקנון לא אושר, ולכן ההרשמה לא נקלטה. שלום'
export const TZINTUK_CONFIRM = 'פרטי הכינוס, מיקומו וזמנו, יימסרו לכם בצינתוק ובהודעה קולית לנייד. לאישור קבלת צינתוקים והודעות מהמערכת הקישו 1.'
export const TZINTUK_DECLINED = 'לא אושרה קבלת צינתוקים מהמערכת, ולכן ההרשמה לא נקלטה. שלום'
export const THANKS = 'ההרשמה נקלטה בהצלחה. שלום'
export const ALREADY = 'נרשמת כבר במערכת בהצלחה. שלום'
export const FAIL = 'שגיאת שרת. נא להתקשר שוב מאוחר יותר'

/** הטקסט הזמני של כל הודעה: מושמע כשלא הועלתה הקלטה. */
export const VOICE_TEXTS: Record<VoiceId, string> = {
  intro: INTRO, enter: ENTER, not_entered: NOT_ENTERED, ask_mobile: ASK_MOBILE, bad_mobile: BAD_MOBILE, no_caller: NO_CALLER, give_up: GIVE_UP,
  ask_name: ASK_NAME, ask_city: ASK_CITY, terms: TERMS_DEFAULT, terms_confirm: TERMS_CONFIRM,
  not_approved: NOT_APPROVED, tzintuk_confirm: TZINTUK_CONFIRM, tzintuk_declined: TZINTUK_DECLINED, thanks: THANKS, already: ALREADY, fail: FAIL,
}

/** ההקלטות של השיחה: המפה השמורה, ומה כבר הועלה לשלוחה שממנה פונים (ext = PBXextensionId). */
export type Voices = { map: VoiceMap; tl?: { state: TlVoiceState; ext: string } }
const NO_VOICES: Voices = { map: {} }

/** הודעה לשיחה: ההקלטה שהועלתה, ואם אין, הטקסט הזמני. כמה מזהים = הודעה אחת ברצף. */
export const msg = (voices: Voices, ...ids: VoiceId[]): TlFile[] =>
  ids.flatMap((id) => voiceFiles(voices.map, id, VOICE_TEXTS[id], voices.tl))

/** הודעה ואז ניתוק. */
export const bye = (voices: Voices, ...ids: VoiceId[]): TlResponse[] =>
  [{ type: 'simpleMessage', files: msg(voices, ...ids) }, hangup()]

export const MAX_MOBILE_ATTEMPTS = 3
/** 🔴 15.12: אחת יותר מאורך הנייד, כדי שהסולמית תסיים את ההקשה. עם max=10 ההקשה נגמרה מעצמה בספרה
 * העשירית, והסולמית שהמתקשר הקיש אחריה (כמו שההודעה מבקשת) נפלה על שלב ההקלטה, קטעה את
 * "הקלט שם" ומיד נשמע צפצוף. 11 ספרות נדחות בבדיקת התקינות כרגיל. */
export const MOBILE_MAX_KEYS = 11
const MOBILE_RE = /^05\d{8}$/
/** מקסימום תווים של נתיב הקלטה שנשמר (הגנה על המסד). */
const MAX_PATH = 500

export const isMobile = (v: string) => MOBILE_RE.test(v)

const recordingOf = (params: TlParams, name: string): string | undefined => {
  const t = String(params[`PATH_${name}`] ?? params[name] ?? '').trim()
  return t ? t.slice(0, MAX_PATH) : undefined
}

/** מזהה הקובץ בטכנוליין (FILEID_<name>) — להורדה ולתמלול.
 * 🔴 07.12: <name> לבדו מחזיר "17791" (מספר השלוחה) ואינו מזהה את ההקלטה. */
const fileIdOf = (params: TlParams, name: string): string =>
  String(params[`FILEID_${name}`] ?? '').trim().slice(0, MAX_PATH)

export type ConferenceTurn = {
  /** הנייד המאומת, כשכבר נקלט (לבדיקת "נרשם כבר") */
  mobile?: string
  /** מה לשמור, רק אחרי אישור התקנון */
  save?: { mobile: string; nameAudio: string; cityAudio: string; nameFileId: string; cityFileId: string }
  result: TlResult
}

const askMobile = (voices: Voices, n: number, lead: VoiceId[]): TlResponse => ({
  type: 'getDTMF', name: `mobile${n}`, max: MOBILE_MAX_KEYS, min: 1, timeout: 6, skipKey: '#', skipValue: 'SKIP', confirmType: 'no',
  files: msg(voices, ...lead, 'ask_mobile'),
})

export function conferenceTurn(params: TlParams, callerPhone: string, voices: Voices = NO_VOICES): ConferenceTurn {
  // 0. כניסה לרישום: פתיח והקשה על 1
  const enter = params.enter
  if (enter === undefined) {
    return {
      result: {
        type: 'simpleMenu', name: 'enter', enabledKeys: '1', times: 2, timeout: 8, errorReturn: 'ERROR',
        files: msg(voices, 'intro', 'enter'),
      },
    }
  }
  if (String(enter).trim() !== '1') return { result: bye(voices, 'not_entered') }

  // 1. נייד: משתנה חדש לכל ניסיון, כדי שערך ישן לא ידלג על השלב
  let mobile: string | undefined
  let lastBad: VoiceId[] = ['bad_mobile']
  for (let n = 1; n <= MAX_MOBILE_ATTEMPTS && !mobile; n++) {
    const raw = params[`mobile${n}`]
    if (raw === undefined) return { result: askMobile(voices, n, n === 1 ? [] : lastBad) }
    const v = String(raw).trim()
    if (v === 'SKIP') {
      if (isMobile(callerPhone)) mobile = callerPhone
      else lastBad = ['no_caller', 'bad_mobile']
    } else if (isMobile(v)) mobile = v
    else lastBad = ['bad_mobile']
  }
  if (!mobile) return { result: bye(voices, 'give_up') }

  // 2-3. שם ועיר (הקלטה, סיום בסולמית)
  const nameAudio = recordingOf(params, 'name')
  if (!nameAudio) return { mobile, result: { type: 'record', name: 'name', max: 20, min: 1, confirm: 'no', maskLog: true, files: msg(voices, 'ask_name') } }
  const cityAudio = recordingOf(params, 'city')
  if (!cityAudio) return { mobile, result: { type: 'record', name: 'city', max: 20, min: 1, confirm: 'no', maskLog: true, files: msg(voices, 'ask_city') } }

  // 4. תקנון: הקראה והקשה על 1
  const terms = params.terms
  if (terms === undefined) {
    return {
      mobile,
      result: {
        type: 'simpleMenu', name: 'terms', enabledKeys: '1', times: 2, timeout: 8, errorReturn: 'ERROR',
        files: msg(voices, 'terms', 'terms_confirm'),
      },
    }
  }
  if (String(terms).trim() !== '1') return { mobile, result: bye(voices, 'not_approved') }

  // 5. אישור קבלת צינתוקים והודעות קוליות: הקשה על 1
  const tzintuk = params.tzintuk
  if (tzintuk === undefined) {
    return {
      mobile,
      result: {
        type: 'simpleMenu', name: 'tzintuk', enabledKeys: '1', times: 2, timeout: 8, errorReturn: 'ERROR',
        files: msg(voices, 'tzintuk_confirm'),
      },
    }
  }
  if (String(tzintuk).trim() !== '1') return { mobile, result: bye(voices, 'tzintuk_declined') }

  // 6. אושר: שמירה וסיום
  return { mobile, save: { mobile, nameAudio, cityAudio, nameFileId: fileIdOf(params, 'name'), cityFileId: fileIdOf(params, 'city') }, result: bye(voices, 'thanks') }
}
