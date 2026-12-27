// 21.12 (שלמה): ההודעות הקבועות של קו היכל החתם סופר (מספר הכינוס) בקול Herzl Ben.
//
// כל הודעה כאן היא טקסט שהזרימות שולחות כפריט נפרד (say), ולכן אפשר להחליף אותו בקובץ בלי לגעת
// בזרימה: הקו מחפש כל פריט טקסט שזהה בדיוק לאחד מאלה, ומשמיע את הקובץ כשכבר הועלה לשלוחה.
// מה שמשתנה לפי המתקשר (שם, מסכת, דפים, שמות הקוויטל) נשאר בהקראה של טכנוליין.
// היצירה וההעלאה: אותו מנגנון של קו הכינוס (conferenceVoiceSync, מפת matchmakers_voices).
// ⚠️ קובץ טהור (בלי מסד): נטען גם במסך הניהול.
// ⚠️ מזהה = אותיות קטנות וקו תחתון בלבד (VOICE_FILE_RE). שינוי טקסט לא יוצר קובץ מחדש — רק מזהה חדש.
import { KV_TEXTS } from '../main/kvitelTexts'
import { T } from './texts'

const L = (id: string, text: string) => ({ id, label: `קו היכל החתם סופר: ${text}`, text })

export const LINE_VOICE_MESSAGES = [
  // הפתיחה. 21.12 צהריים: נוסח חדש של שלמה ("הגעתם למערכת הטלפונית...") — מזהה חדש, כדי שתיווצר הקלטה חדשה
  L('line_welcome_sys', T.welcome),
  L('line_menu', T.topMenu),
  L('line_shas_soon', T.shasSoon),
  // קוויטל
  L('line_kv_prev_plain', KV_TEXTS.prevPlain),
  L('line_kv_saved_menu', KV_TEXTS.savedMenu),
  L('line_kv_record', KV_TEXTS.record),
  L('line_kv_rec_confirm', KV_TEXTS.recConfirm),
  L('line_kv_rec_done', KV_TEXTS.recDone),
  L('line_kv_sent', KV_TEXTS.savedDone),
  // חלוקת הש"ס: זיהוי ורישום
  L('line_shas_intro', T.shasIntro),
  L('line_ask_id', T.askId),
  L('line_bad_id', T.badId),
  L('line_closed', T.closed),
  L('line_new_learner', T.newLearner),
  // 22.12: שם פרטי ושם משפחה בנפרד, עיר רק מהרשימה, והצעת השם ממאגר הצאצאים
  L('line_known_menu', T.knownMenu),
  L('line_ask_first', T.askFirst),
  L('line_ask_last', T.askLast),
  L('line_heard', T.heard),
  L('line_confirm_redo', T.confirmOrRedo),
  L('line_first_unclear', T.firstUnclear),
  L('line_last_unclear', T.lastUnclear),
  L('line_name_office', T.nameForOffice),
  L('line_phone_is', T.phoneIs),
  L('line_phone_ok', T.phoneConfirm),
  L('line_ask_phone', T.askPhone),
  L('line_bad_phone', T.badPhone),
  L('line_ask_city_only', T.askCity),
  L('line_city_is', T.cityIs),
  L('line_city_unclear', T.cityUnclear),
  L('line_city_ok_menu', T.cityOkMenu),
  L('line_city_pick', T.cityPick),
  L('line_city_list', T.cityListIntro),
  L('line_city_pick_menu', T.cityPickMenu),
  L('line_city_list_menu', T.cityListMenu),
  L('line_details_saved', T.detailsSaved),
  L('line_must_choose', T.mustChoose),
  L('line_not_done', T.notDone),
  // הלימודים שלי
  L('line_your_list', T.yourList),
  L('line_home_add', T.homeAdd),
  L('line_home_cancel', T.homeCancel),
  L('line_home_repeat', T.homeRepeat),
  // בחירת לימוד
  L('line_seder_menu', T.sederMenu),
  L('line_seder_first', T.sederMenuFirst),
  L('line_tractate_ask', T.tractateAsk),
  L('line_bad_choice', T.badChoice),
  L('line_free_are', T.freeAre),
  L('line_partial_menu', T.partialMenu),
  L('line_ask_from', T.askFrom),
  L('line_ask_to', T.askTo),
  L('line_chose', T.chose),
  L('line_one_daf', T.dafCount(1)),
  L('line_confirm_take', T.confirmTake),
  L('line_range_taken', T.rangeTaken),
  L('line_took', T.took),
  L('line_you_took', T.youTook),
  L('line_after_take', T.afterTake),
  // ביטול
  L('line_cancel_own', T.cancelOwnPhoneOnly),
  L('line_cancel_pick', T.cancelPick),
  L('line_cancel_ok', T.cancelConfirm),
  L('line_cancelled', T.cancelled),
  // סיום ותקלות
  L('line_bye', T.bye),
  L('line_no_answer', T.noAnswer),
  L('line_error', T.error),
] as const

export type LineVoiceId = (typeof LINE_VOICE_MESSAGES)[number]['id']

/** הנוסח לקריין: בלי ראשי תיבות שהקול קורא כאותיות. */
export function speakable(text: string): string {
  return text
    .replace(/ש"ס/g, 'שָּׁס')
    .replace(/כ"ה בתשרי/g, 'עשרים וחמישה בתשרי')
}

/** טקסט בשיחה → מזהה ההודעה המוקלטת. */
export const LINE_TEXT_TO_ID: ReadonlyMap<string, LineVoiceId> = new Map(LINE_VOICE_MESSAGES.map((m) => [m.text, m.id]))
export const LINE_VOICE_IDS: ReadonlySet<string> = new Set(LINE_VOICE_MESSAGES.map((m) => m.id))
