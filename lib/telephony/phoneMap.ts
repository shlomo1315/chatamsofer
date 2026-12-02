// מפת הטלפון: לכל שלוחה, בסדר ההשמעה, אילו הודעות היא משמיעה. מקור אחד למסך "מפת הטלפון" באדמין.
// הטקסטים עצמם נשארים במקורות הקיימים (app_settings), והמפה רק מסדרת מפתחות לפי שלוחה ושלב.
// כל מפתח של מקור ניתן לעריכה חייב להופיע כאן בשלב או ברשימת "ישנות" (נבדק ב-phoneMap.test.ts).
import type { MessageSource } from './catalog'

export type MapStage = { title: string; when: string; keys: string[] }
export type FixedMsg = { where: string; text: string }
export type MapExt = {
  id: string
  /** המקש בתפריט הראשי (או "—" כשהשלוחה אינה מקש) */
  press: string
  name: string
  how: string
  source?: MessageSource
  stages: MapStage[]
  /** מפתחות שהקו כבר לא קורא (נשארו במסד ובקוד) */
  legacy?: string[]
  /** נוסחים שכתובים בקוד ואי אפשר לערוך מהמסך */
  fixed?: FixedMsg[]
}

export const PHONE_MAP: MapExt[] = [
  {
    id: 'main/menu', press: '—', name: 'תפריט ראשי', how: 'כל שיחה נכנסת', source: 'menu',
    stages: [
      { title: 'פתיחה', when: 'בכל שיחה, לפי הסדר: הודעה זמנית, ברכה, התפריט. הודעה ריקה מדולגת', keys: ['temp_notice', 'welcome', 'menu'] },
      { title: 'מקש 3 למוקד מורשה', when: 'נשמע רק למי שמתקשר מטלפון של מוקד מורשה, מיד אחרי התפריט', keys: ['centerMenu'] },
      { title: 'הקשה שגויה', when: 'כשמקישים מספר שאינו בתפריט. אחריה התפריט חוזר', keys: ['invalid'] },
    ],
  },
  {
    id: 'main/notice', press: '9', name: 'הודעה כללית', how: 'תפריט ראשי · 9, ואז ניתוק', source: 'menu',
    stages: [{ title: 'ההודעה', when: 'מושמעת במלואה ואחריה השיחה מסתיימת', keys: ['notice'] }],
  },
  {
    id: 'main/holidays', press: '1', name: 'חלוקות חגים', how: 'תפריט ראשי · 1', source: 'holiday',
    stages: [
      { title: 'פתיחת השלוחה: חלוקה בשלבים (למשל חנוכה)', when: 'הנוסח נבחר לפי שלב החלוקה: רישום פתוח, סגור (מוקדים), הכנה, או חלוקה פעילה', keys: ['phase_menu_open', 'phase_menu_centers', 'phase_menu_setup', 'phase_menu', 'phase_not_open', 'phase_not_registered'] },
      { title: 'פתיחת השלוחה: חלוקת "טלפון בלבד"', when: 'כשהחלוקה נקייה בלי שלבים: רישום, זכאות, המוקד שלי', keys: ['reg_main_menu'] },
      { title: 'פתיחת השלוחה: מצב ישן (תשרי)', when: 'כשאין חלוקה בשלבים ואין "טלפון בלבד"', keys: ['main_menu'] },
      { title: 'רישום בטלפון (מקש 1)', when: 'זיהוי לפי ת״ז, בדיקות זכאות, שאלות, והודעת סיום', keys: [
        'reg_ask_id_full', 'id_invalid', 'reg_id_not_found', 'not_found', 'not_eligible', 'reg_deep_review', 'reg_already_received',
        'reg_to_registration', 'reg_questions_notice', 'reg_ask_birth', 'reg_ask_birth_couple', 'reg_birth_no_match',
        'reg_ask_phone', 'reg_phone_mismatch', 'reg_ask_lineage', 'reg_ask_need', 'reg_declined',
        'reg_success_received', 'reg_final_plural', 'reg_goodbye', 'failed'] },
      { title: 'בדיקת זכאות (מקש 2)', when: 'זיהוי ת״ז ותאריך לידה, ואז הסטטוס', keys: [
        'elig_already_registered', 'elig_registered_pending', 'elig_can_apply', 'elig_registration_passed',
        'not_registered_dist', 'eligible_yes', 'eligible_pending'] },
      { title: 'המוקד שלי (מקש 3)', when: 'שמיעת המוקד שנבחר, פרטי חלוקה וכרטיס', keys: [
        'center_none', 'center_none_redirect', 'center_yours', 'center_update_later', 'phase_dist_details', 'phase_card_prompt', 'card_already', 'pending_approval'] },
      { title: 'בחירת מוקד', when: 'זיהוי, בדיקות, בחירת אזור ועיר ומוקד, אישור וסיום', keys: [
        'centers_ask_id', 'centers_deep_review', 'centers_not_pending', 'centers_closed', 'centers_deadline_over', 'center_already', 'center_full',
        'centers_intro', 'centers_countdown', 'ask_region', 'ask_city_intro', 'ask_city', 'ask_center', 'center_confirm',
        'center_success_lock', 'center_voucher_notice', 'card_center_ended', 'center_hours_later'] },
      { title: 'הודעות כלליות (מקש 4)', when: 'בחלוקה בשלבים', keys: ['general_announcements'] },
      { title: 'שובר בפקס (מקש 5)', when: 'בחלוקה בשלבים', keys: ['fax_ask_phone', 'fax_phone_mismatch', 'fax_ask_number', 'fax_invalid_number', 'fax_sent', 'fax_failed', 'fax_no_center'] },
      { title: 'חיבור כרטיס נדרים', when: 'שיוך כרטיס אחרי בחירת מוקד', keys: [
        'card_pickup_closed', 'card_pickup_ended', 'card_phone_unknown', 'card_ask_id_multi', 'card_id_not_on_phone', 'card_no_center', 'card_center_not_open',
        'card_ask', 'card_invalid', 'card_readback', 'card_success', 'card_failed', 'card_ready'] },
      { title: 'רישום במצב ישן', when: 'רק כשאין חלוקה בשלבים', keys: ['ask_id', 'identify', 'ask_confirm', 'success', 'already'] },
      { title: 'כלליות', when: 'חלוקה סגורה או ביטול', keys: ['closed', 'cancelled'] },
    ],
    legacy: ['identify_intro', 'center_success', 'reg_notice', 'reg_welcome', 'reg_ask_id', 'reg_birth_mismatch', 'reg_success_pending', 'reg_to_centers', 'reg_center_later', 'reg_already_registered', 'phase_closed_wait'],
  },
  {
    id: 'main/maternity', press: '2', name: 'יולדות', how: 'תפריט ראשי · 2', source: 'maternity',
    stages: [
      { title: 'זיהוי לפי הטלפון', when: 'ברכה אישית לפי הטלפון, או הסבר למה אי אפשר להמשיך', keys: ['identify', 'welcome', 'welcome_card_exists', 'not_found', 'no_birth', 'pending_approval', 'card_not_allocated', 'card_already_linked'] },
      { title: 'מספר כרטיס', when: 'הקשת 16 ספרות, הקראה ואישור (1 אישור, 2 תיקון)', keys: ['ask_card', 'invalid_card', 'card_length', 'card_readback', 'no_card_found'] },
      { title: 'בחירת מוקד', when: 'רשימת המוקדים והקשת קוד', keys: ['center_intro', 'center_item', 'invalid_center'] },
      { title: 'תוצאה', when: 'חיבור הכרטיס, כשלים ושגיאות', keys: ['link_success', 'link_fail', 'not_in_nedarim', 'card_saved_no_center', 'system_error'] },
    ],
  },
  {
    id: 'main/center-load', press: '3', name: 'טעינת מוקד', how: 'תפריט ראשי · 3 (רק לטלפון של מוקד מורשה)',
    stages: [],
    fixed: [
      { where: 'זיהוי וכרטיס', text: 'שלום [שם]. הטלפון שלך מזוהה. הקש את מספר הכרטיס בן 16 ספרות' },
      { where: 'כרטיס לא תקין', text: 'מספר הכרטיס חייב להכיל 16 ספרות' },
      { where: 'אישור כרטיס', text: 'הכרטיס שהקשת הוא [ספרות]. לאישור הקישו 1, לתיקון הקישו 2' },
      { where: 'לפני טעינה', text: 'היתרה שלך בכרטיס היא [סכום]. לביצוע טעינה של החודש הקישו 1' },
      { where: 'הצלחה', text: 'הטעינה בוצעה בהצלחה. תודה' },
      { where: 'כבר נטען', text: 'שים לב, החודש הזה כבר הועברה לך הטעינה' },
      { where: 'שגיאות', text: 'אין מלאי · הטעינה כבר בטיפול · המספר אינו מורשה · יותר מדי ניסיונות · אירעה שגיאה בטעינה' },
    ],
  },
  {
    id: 'main/kvitel', press: '—', name: 'קוויטלאך', how: 'שלוחה ישירה',
    stages: [],
    fixed: [
      { where: 'בקשת הקלטה', text: 'נא אמרו אחרי הצליל את השמות. לכל שם: השם, בן או בת, שם האם, והבקשה. בסיום הקישו סולמית' },
      { where: 'יש שמות שמורים', text: 'שלום, כאן קוויטלאך היכל החתם סופר. השמות ששלחתם בפעם הקודמת … לשליחת השמות האלה הקישו 1. להקלטת שמות חדשים הקישו 2' },
      { where: 'סיום (שמורים)', text: 'השמות נשלחו ויוזכרו בתפילה על הציון הקדוש. תודה ושלום' },
      { where: 'סיום (הקלטה)', text: 'השמות נקלטו ויוזכרו בתפילה על הציון הקדוש. תודה ושלום' },
    ],
  },
  {
    id: 'main/otp', press: '—', name: 'קוד אימות', how: 'שיחה יוצאת',
    stages: [],
    fixed: [
      { where: 'הקראת הקוד', text: 'קוד הכניסה שלך הוא [ספרות]. אני חוזר [ספרות]' },
      { where: 'שגיאות', text: 'הקוד פג תוקף · לא נמצא קוד פעיל · שגיאה במספר המתקשר · שגיאת מערכת' },
    ],
  },
  {
    id: 'yerid/menu', press: '—', name: 'יריד ספרים: מכירה בטלפון', how: 'קו נפרד, כל שיחה נכנסת', source: 'bookfair',
    stages: [
      { title: 'פתיחה ותפריט (1 הזמנה חדשה, 2 קיימת, 3 שירות)', when: 'ברכה, מועד סגירה והתפריט', keys: ['welcome', 'open_until', 'to_menu', 'main_menu', 'main_menu_retry'] },
      { title: 'היריד סגור', when: 'כשהיריד סגור או שהעונה הסתיימה', keys: ['season_closed', 'season_notice', 'season_urgent', 'season_inquiry_intro', 'closed'] },
      { title: 'תפריט ההזמנה (מקש 1)', when: 'זיהוי ספר לפי מק״ט או קטגוריה', keys: ['order_menu', 'ask_sku'] },
      { title: 'קטגוריות ורשימות', when: 'ניווט בין ספרים', keys: ['category_menu', 'category_item', 'category_empty', 'list_nav', 'list_all_nav', 'list_end', 'list_start'] },
      { title: 'בחירת ספר וכמות', when: 'אישור הספר, מחיר וכמות', keys: [
        'book_chosen', 'book_chosen_prefix', 'price_is_word', 'book_chosen_price', 'confirm_book', 'book_saved', 'after_save',
        'sku_not_found', 'sku_retry', 'book_sold_out', 'ask_sku_other', 'price_word', 'shekels_word', 'ask_qty', 'qty_invalid', 'qty_unavailable'] },
      { title: 'סל', when: 'הוספה לסל וספר נוסף', keys: ['added_to_cart', 'ask_more', 'ask_more_retry', 'ask_next_sku'] },
      { title: 'אספקה', when: 'איסוף עצמי או משלוח, עיר וכתובת', keys: [
        'ask_delivery', 'ask_delivery_retry', 'ask_city', 'city_item', 'city_unknown', 'city_list_only', 'shipping_unavailable', 'call_office',
        'shipping_to', 'ask_address', 'no_recording'] },
      { title: 'שם המזמין והקראת התמלול', when: 'הקלטת שם וכתובת ואישורם', keys: ['ask_name', 'no_name_recording', 'heard_address', 'heard_name', 'confirm_heard'] },
      { title: 'סיכום ותשלום', when: 'סכום ההזמנה, מעבר לסליקה, ביטול', keys: [
        'total_books', 'for_books', 'plus_shipping', 'shipping_fee_word', 'no_shipping_fee', 'grand_total', 'ask_pay', 'payment_intro', 'ask_pay_retry', 'cancelled'] },
      { title: 'סיום', when: 'תוצאת התשלום ופרידה', keys: ['paid_ok', 'order_number', 'goodbye', 'paid_fail', 'paid_unknown', 'paid_fail_retry'] },
      { title: 'הזמנה קיימת (מקש 2)', when: 'הקראת הזמנות ומצבן', keys: [
        'orders_none', 'orders_intro', 'order_num_word', 'order_sum_word', 'order_status_word', 'status_paid', 'status_picking', 'status_packed',
        'status_shipped', 'status_delivered', 'status_refunded', 'status_partially_refunded'] },
      { title: 'שירות לקוחות (מקש 3)', when: 'השארת פנייה', keys: ['inquiry_intro', 'inquiry_saved', 'inquiry_failed'] },
      { title: 'שגיאות', when: 'תקלות כלליות', keys: ['order_error', 'input_error', 'server_error'] },
    ],
  },
  {
    id: 'yerid/credits', press: '—', name: 'יריד ספרים: זיכויים', how: 'שלוחה ישירה',
    stages: [],
    fixed: [
      { where: 'פתיחה', text: 'שלום [שם], כאן היכל החתם סופר. לא סיפקנו לכם את הספרים הבאים … אנחנו מזכים אתכם בסכום של [סכום]. להמשך הקישו 1. לסיום הקישו 2' },
      { where: 'פרטי חשבון', text: 'שם בעל החשבון, מספר בנק, סניף וחשבון, ואישור הפרטים (1 אישור)' },
      { where: 'סיום', text: 'הפרטים התקבלו. הזיכוי יועבר לחשבון שמסרתם. תודה רבה ושלום' },
      { where: 'שגיאות', text: 'לא זוהה מספר המתקשר · לא נמצא זיכוי פתוח · אירעה תקלה בשמירה' },
    ],
  },
  {
    id: 'distributors/menu', press: '—', name: 'מפיצים', how: 'קו נפרד, כל שיחה נכנסת',
    stages: [],
    fixed: [
      { where: 'פתיחה למפיץ מזוהה', text: 'שלום [שם], כאן מערך המפיצים של גיליונות החתם סופר. אתם מקבלים [כמות] גיליונות בכל שבוע' },
      { where: 'תפריט', text: '1 קבלת גיליונות · 2 תקלה · 3 תוספת · 4 הפחתה · 5 עדכון כתובת · 6 הפסקת הפצה · 7 סעודת ההילולא · 8 נציג' },
      { where: 'לא מזוהה', text: 'אתם לא מזוהים במערכת. ניתן להשאיר הודעה מסודרת למנהל אחרי הצליל, כולל שם ומספר טלפון' },
      { where: 'אישורים', text: 'הדיווח התקבל · הכתובת החדשה התקבלה · ההודעה התקבלה · ההתנתקות נרשמה' },
    ],
  },
  {
    id: 'matchmakers/menu', press: '—', name: 'כנס שדכנים', how: 'קו נפרד, כל שיחה נכנסת',
    stages: [],
    fixed: [
      { where: 'פתיחה', text: 'שלום וברכה, הינכם מועברים לרישום.' },
      { where: 'נייד', text: 'הזן מספר נייד וסולמית לסיום, או הקש סולמית לשמירת הנייד שממנו התקשרתם כעת.' },
      { where: 'שם ועיר', text: 'הקלט בקול ברור שם משפחה ופרטי, ולסיום סולמית. · הקלט בקול ברור את עיר המגורים שלכם, ולסיום סולמית.' },
      { where: 'תקנון', text: 'הקראת התקנון (נערך במלגות שדכנים) · לאישור התקנון הקישו 1.' },
      { where: 'סיום', text: 'ההרשמה נקלטה בהצלחה. שלום · נרשמת כבר במערכת בהצלחה. שלום · התקנון לא אושר, ולכן ההרשמה לא נקלטה. שלום' },
    ],
  },
]

/** כל המפתחות של מקור: בשלבים ובישנות. */
export function mappedKeys(source: MessageSource): Set<string> {
  const out = new Set<string>()
  for (const e of PHONE_MAP) {
    if (e.source !== source) continue
    for (const s of e.stages) for (const k of s.keys) out.add(k)
    for (const k of e.legacy ?? []) out.add(k)
  }
  return out
}
