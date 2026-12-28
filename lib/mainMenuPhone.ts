// ─────────────────────────────────────────────────────────────────────────────
// הודעות התפריט הראשי — הטקסטים שהמתקשר שומע בשלוחה הראשית.
//
// ⚠️ אותו דפוס בדיוק כמו holidayPhoneMessages / maternityPhoneMessages: מטא
// לעריכה במסך, וברירת מחדל בקוד. כך העריכה, ההקלטה והקול הנוירוני עובדים
// כאן בלי מנגנון נוסף.
// ─────────────────────────────────────────────────────────────────────────────

export const MAIN_MENU_MSG_KEY = 'phone_main_menu_messages'

export type MainMenuMsg = { text: string; audio?: string | null }
export type MainMenuMessages = Record<string, MainMenuMsg>

export type MainMenuMsgMeta = {
  key: string
  label: string
  defaultText: string
  allowAudio: boolean
  placeholders?: string[]
  hint?: string
}

export const MAIN_MENU_MESSAGE_META: MainMenuMsgMeta[] = [
  {
    key: 'temp_notice',
    label: 'הודעה זמנית בתחילת התפריט',
    defaultText: 'שימו לב, נשלחה אליכם הודעה חדשה. ניתן לשמוע את ההודעה בשלוחה 9.',
    allowAudio: true,
    hint: 'נשמעת לפני "ברוכים הבאים", רק בפתיחה. ריק — מדלגים עליה (לרוקן בסוף הקמפיין).',
  },
  {
    // 🔴 06.12 (שלמה): למתקשר שמספרו רשום אצל משפחה "ממתינה לתיקון" (lib/awaitingFix).
    key: 'awaiting_fix_notice',
    label: 'הודעה למשפחה שנשלח אליה בירור',
    defaultText: 'שימו לב, נשלחה אליכם בקשה לבירור מהמשרד, ועליכם לטפל בה. כל עוד הבירור לא טופל, אין אפשרות להגיש בקשות במערכת. את הבירור ניתן להשלים דרך הקישור שנשלח אליכם במייל, או בפנייה למשרד.',
    allowAudio: true,
    hint: 'נשמעת בפתיחת השיחה, לפני ההודעה הזמנית, רק למי שהמספר שלו רשום אצל משפחה שנשלח אליה בירור והיא טרם טיפלה בו.',
  },
  {
    // 🔴 13.12 (שלמה): כשהשומר על נדרים עצר את הפניות (lib/nedarimGuard) —
    // שיוך כרטיס לא יכול להצליח, ולכן לא נותנים להיכנס לתפריט בכלל.
    key: 'overload_notice',
    label: 'עומס חריג (הקו סגור זמנית)',
    defaultText: 'אין אפשרות להיכנס למערכת עקב עומס חריג. אנא נסו שוב מאוחר יותר.',
    allowAudio: true,
    hint: 'נשמעת במקום כל התפריט, ואחריה השיחה מסתיימת, רק כשהפניות לנדרים נעצרו זמנית בגלל עומס (בדרך כלל לרבע שעה). ריק — התפריט הרגיל נשמע כרגיל.',
  },
  {
    key: 'welcome',
    label: 'ברוכים הבאים',
    defaultText: 'ברוכים הבאים להיכל החתם סופר',
    allowAudio: true,
    hint: 'ההודעה הראשונה שנשמעת. ריק — מדלגים עליה ועוברים ישר לתפריט.',
  },
  {
    key: 'menu',
    label: 'התפריט הראשי',
    defaultText: 'לרישום לחלוקת החגים הקישו 1, לשיוך כרטיס מזון ליולדת או לקבלת השוברים הקישו 2, להודעות הקישו 9',
    allowAudio: true,
    hint: 'התפריט עצמו. ⚠️ המספרים כאן חייבים להתאים למה שהתפריט באמת מקבל (1 חגים · 2 יולדות · 9 הודעות). יריד הספרים אינו כאן — הוא שלוחה נפרדת עם כתובת משל עצמה.',
  },
  {
    key: 'centerMenu',
    label: 'מקש למוקד מורשה (3)',
    defaultText: 'למעבר לטעינת הכרטיס של המוקד שלכם הקישו 3',
    allowAudio: true,
    hint: 'נשמע רק למתקשר מטלפון של מוקד מורשה, מיד אחרי התפריט הרגיל. ⚠️ המקש כאן חייב להישאר 3.',
  },
  {
    key: 'notice',
    label: 'הודעה כללית (מקש 9)',
    // נוסח ההקראה של קמפיין חנוכה (AUDIO_TEXT ב-campaigns/hanukkah.ts). השיחה
    // מסתיימת אחרי ההודעה, ולכן במקום "הקישו 1 / 2" — חזרה לקו והקשה 1.
    defaultText:
      'שלום וברכה. הודעה משמחת מטעם איגוד הצאצאים שעל ידי היכל החתם סופר. לקראת ימי החנוכה תתקיים בעזרת השם חלוקת מענק סימלי בסך 250 שקלים לאלו הזקוקים לכך. ' +
      'המרגישים צורך בקבלת הסיוע יכולים להירשם כעת במספר הטלפון 0; 2; 3; 7; 6; 6; 3; 6; 3. הרישום הוא רק דרך הטלפון ואין אפשרויות רישום נוספות. ' +
      'הרישום יתקיים אך ורק עד היום יום שלישי י״ד כסליו תשפ״ז בשעה 10 בלילה. לאחר מכן לא יתאפשר הרישום בשום אופן! ' +
      'לרישום התקשרו שוב לקו זה והקישו 1. בברכת א פריילעכן חנוכה.',
    allowAudio: true,
    hint: 'הודעה חופשית — שעות פעילות, עדכון על חלוקה, או כל הודעה זמנית.',
  },
  {
    key: 'invalid',
    label: 'הקשה שגויה',
    defaultText: 'הקשה שגויה',
    allowAudio: true,
    hint: 'נשמע כשמקישים מספר שאינו בתפריט. אחריו התפריט מושמע שוב.',
  },
]

/** ברירות המחדל, לשימוש כשטרם נשמרו הודעות. */
export function defaultMainMenuMessages(): MainMenuMessages {
  const out: MainMenuMessages = {}
  for (const m of MAIN_MENU_MESSAGE_META) out[m.key] = { text: m.defaultText, audio: null }
  return out
}

/**
 * ממזג את מה שנשמר עם ברירות המחדל.
 *
 * ⚠️ הודעה שנוספה לקוד אחרי השמירה האחרונה חייבת לקבל את ברירת המחדל שלה
 * ולא להיעלם — אחרת התפריט משמיע שקט במקום מקש שקיים.
 */
/**
 * ברירות מחדל קודמות מהקוד. 🔴 שמירה במסך הניהול כתבה בעבר את כל ההודעות,
 * כולל ברירות מחדל שלא נערכו, ולכן "אין כרגע הודעות חדשות" הוקפא במסד וגבר
 * על נוסח חנוכה בשלוחה 9 (24.11). ערך שמור ששווה לאחד מאלה = לא נערך.
 */
export const LEGACY_DEFAULT_TEXTS: Record<string, string[]> = {
  notice: ['אין כרגע הודעות חדשות'],
}

const norm = (s: string) => s.trim().replace(/[.\s]+$/, '')

function isLegacyDefault(key: string, text: string): boolean {
  return (LEGACY_DEFAULT_TEXTS[key] ?? []).some(t => norm(t) === norm(text))
}

export function mergeMainMenuMessages(saved: unknown): MainMenuMessages {
  const out = defaultMainMenuMessages()
  if (!saved || typeof saved !== 'object') return out
  for (const m of MAIN_MENU_MESSAGE_META) {
    const v = (saved as Record<string, unknown>)[m.key]
    if (!v || typeof v !== 'object') continue
    const rec = v as { text?: unknown; audio?: unknown }
    // נוסח ישן שלא נערך: גם קובץ קול שצורף אליו משמיע את הנוסח הישן
    if (typeof rec.text === 'string' && isLegacyDefault(m.key, rec.text)) continue
    out[m.key] = {
      // ⚠️ מחרוזת ריקה נשמרת כפי שהיא: "ריק = דלג" הוא בחירה מפורשת
      // (למשל ברכת פתיחה שלא רוצים), ולא היעדר הגדרה.
      text: typeof rec.text === 'string' ? rec.text : m.defaultText,
      audio: typeof rec.audio === 'string' && rec.audio ? rec.audio : null,
    }
  }
  return out
}

/**
 * מה שנשמר במסד: רק הודעות שנערכו. הודעה ששווה לברירת המחדל ובלי קובץ קול
 * לא נשמרת, כדי ששינוי נוסח בקוד ייכנס לתוקף ולא יוקפא בשמירה הבאה.
 */
export function toStoredMainMenuMessages(input: MainMenuMessages): MainMenuMessages {
  const merged = mergeMainMenuMessages(input)
  const out: MainMenuMessages = {}
  for (const m of MAIN_MENU_MESSAGE_META) {
    const rec = merged[m.key]
    if (rec && (rec.audio || rec.text !== m.defaultText)) out[m.key] = rec
  }
  return out
}

// ── שמירה וטעינה ─────────────────────────────────────────────────────────────
// ⚠️ app_settings היא עמודת text: הערך נשמר כמחרוזת JSON. שמירת אובייקט
// גולמי נכשלת בשקט ומייצרת "[object Object]".
import { getServiceClient } from './apiAuth'

export async function getMainMenuMessages(): Promise<MainMenuMessages> {
  const admin = getServiceClient()
  if (!admin) return defaultMainMenuMessages()
  try {
    const { data } = await admin.from('app_settings')
      .select('value').eq('key', MAIN_MENU_MSG_KEY).maybeSingle()
    return mergeMainMenuMessages(data?.value ? JSON.parse(String(data.value)) : null)
  } catch {
    return defaultMainMenuMessages()
  }
}

export async function saveMainMenuMessages(input: MainMenuMessages): Promise<boolean> {
  const admin = getServiceClient()
  if (!admin) return false
  // ⚠️ ממוזג מעל ברירות המחדל ולא נשמר כפי שהתקבל: קלט חלקי היה מוחק
  // הודעות שלא נערכו.
  const { error } = await admin.from('app_settings').upsert({
    key: MAIN_MENU_MSG_KEY,
    value: JSON.stringify(toStoredMainMenuMessages(input)),
    updated_at: new Date().toISOString(),
  }, { onConflict: 'key' })
  return !error
}

/**
 * קובע (או מסיר) את קובץ הקול של הודעה בתפריט הראשי.
 *
 * ⚠️ נשמר שם הקובץ היחסי לשלוחה בלבד; ה-webhook מנגן אותו כ-`f-<audio>`.
 * audio=null מחזיר את ההודעה להקראת טקסט (TTS).
 */
export async function setMainMenuMessageAudio(key: string, audio: string | null): Promise<boolean> {
  if (!MAIN_MENU_MESSAGE_META.some(m => m.key === key)) return false
  const messages = await getMainMenuMessages()
  const current = messages[key]
  if (!current) return false
  messages[key] = { ...current, audio }
  return saveMainMenuMessages(messages)
}
