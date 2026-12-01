// רישום לכנס השדכנים בטלפון — לוגיקה טהורה (בלי מסד). הזרימה קבועה, וכל פנייה היא צעד אחד:
// נייד (הקשה, # = הנייד שממנו התקשרו) ← שם (הקלטה) ← עיר (הקלטה) ← תקנון (1 לאישור) ← שמירה.
// השלב הבא הוא הראשון שעוד אין לו תשובה ב-REQUEST המצטבר. שורה נשמרת רק אחרי אישור התקנון.
import { askDigits, goodbye, menu, say } from '../modules'
import type { TlFile, TlParams, TlResult } from '../types'

export const INTRO = 'שלום וברכה, הינכם מועברים לרישום.'
export const ASK_MOBILE = 'הזן מספר נייד וסולמית לסיום, או הקש סולמית לשמירת הנייד שממנו התקשרתם כעת.'
export const BAD_MOBILE = 'מספר הנייד שהוזן אינו תקין. יש להזין עשר ספרות שמתחילות ב-05.'
export const NO_CALLER = 'לא הצלחנו לזהות את הנייד שממנו התקשרתם.'
export const GIVE_UP = 'לא הצלחנו לקלוט מספר נייד תקין. נא להתקשר שוב. שלום'
export const ASK_NAME = 'הקלט בקול ברור שם משפחה ופרטי, ולסיום סולמית.'
export const ASK_CITY = 'הקלט בקול ברור את עיר המגורים שלכם, ולסיום סולמית.'
export const TERMS_DEFAULT = 'כאן יוקרא תקנון הכנס.'
export const TERMS_CONFIRM = 'לאישור התקנון הקישו 1.'
export const NOT_APPROVED = 'התקנון לא אושר, ולכן ההרשמה לא נקלטה. שלום'
export const THANKS = 'ההרשמה נקלטה בהצלחה. שלום'
export const ALREADY = 'נרשמת כבר במערכת בהצלחה. שלום'

export const MAX_MOBILE_ATTEMPTS = 3
const MOBILE_RE = /^05\d{8}$/
/** מקסימום תווים של נתיב הקלטה שנשמר (הגנה על המסד). */
const MAX_PATH = 500

export const isMobile = (v: string) => MOBILE_RE.test(v)

const recordingOf = (params: TlParams, name: string): string | undefined => {
  const t = String(params[`PATH_${name}`] ?? params[name] ?? '').trim()
  return t ? t.slice(0, MAX_PATH) : undefined
}

/**
 * ההקלטה שמוקראת כתקנון, מההגדרה בלשונית (app_settings): ריק = טקסט זמני,
 * כתובת https = קובץ מהכתובת, אחרת = שם קובץ שהועלה לטכנוליין.
 */
export function termsFilesFromSetting(value: string | null | undefined): TlFile[] {
  const v = (value ?? '').trim()
  if (!v) return say(TERMS_DEFAULT)
  if (/^https:\/\//i.test(v)) {
    const last = v.split('?')[0].split('/').pop() ?? ''
    return [{ fileLink: v, fileName: /^[\w.-]{1,80}$/.test(last) ? last : 'terms.mp3' }]
  }
  return [{ fileName: v.slice(0, 120) }]
}

export type ConferenceTurn = {
  /** הנייד המאומת, כשכבר נקלט (לבדיקת "נרשם כבר") */
  mobile?: string
  /** מה לשמור, רק אחרי אישור התקנון */
  save?: { mobile: string; nameAudio: string; cityAudio: string }
  /** true כשהצעד הבא הוא התקנון (כדי לטעון את ההקלטה מההגדרות) */
  needsTerms: boolean
  result: TlResult
}

export function conferenceTurn(params: TlParams, callerPhone: string, termsFiles: TlFile[] = say(TERMS_DEFAULT)): ConferenceTurn {
  // 1. נייד: משתנה חדש לכל ניסיון, כדי שערך ישן לא ידלג על השלב
  let mobile: string | undefined
  let lastBad: string | undefined
  for (let n = 1; n <= MAX_MOBILE_ATTEMPTS && !mobile; n++) {
    const raw = params[`mobile${n}`]
    if (raw === undefined) {
      const files = n === 1 ? say(INTRO, ASK_MOBILE) : say(lastBad ?? BAD_MOBILE, ASK_MOBILE)
      return { needsTerms: false, result: askDigits(`mobile${n}`, 10, files, { min: 1 }) }
    }
    const v = String(raw).trim()
    if (v === 'SKIP') {
      if (isMobile(callerPhone)) mobile = callerPhone
      else lastBad = `${NO_CALLER} ${BAD_MOBILE}`
    } else if (isMobile(v)) mobile = v
    else lastBad = BAD_MOBILE
  }
  if (!mobile) return { needsTerms: false, result: goodbye(GIVE_UP) }

  // 2-3. שם ועיר (הקלטה, סיום בסולמית)
  const nameAudio = recordingOf(params, 'name')
  if (!nameAudio) return { mobile, needsTerms: false, result: { type: 'record', name: 'name', max: 20, min: 1, confirm: 'no', maskLog: true, files: say(ASK_NAME) } }
  const cityAudio = recordingOf(params, 'city')
  if (!cityAudio) return { mobile, needsTerms: false, result: { type: 'record', name: 'city', max: 20, min: 1, confirm: 'no', maskLog: true, files: say(ASK_CITY) } }

  // 4. תקנון: הקראה והקשה על 1
  const terms = params.terms
  if (terms === undefined) {
    return { mobile, needsTerms: true, result: menu('terms', ['1'], [...termsFiles, ...say(TERMS_CONFIRM)], { times: 2, timeout: 8 }) }
  }
  if (String(terms).trim() !== '1') return { mobile, needsTerms: false, result: goodbye(NOT_APPROVED) }

  // 5. אושר: שמירה וסיום
  return { mobile, needsTerms: false, save: { mobile, nameAudio, cityAudio }, result: goodbye(THANKS) }
}
