// מפת הטלפון: לכל שלוחה, בסדר ההשמעה, אילו הודעות היא משמיעה. מקור אחד למסך "מפת הטלפון" באדמין.
// הטקסטים עצמם נשארים במקורות הקיימים (app_settings), והמפה רק מסדרת מפתחות לפי שלוחה ושלב.
// כל מפתח של מקור ניתן לעריכה חייב להופיע כאן בשלב או ברשימת "ישנות" (נבדק ב-phoneMap.test.ts).
import type { MessageSource } from './catalog'

export type MapStage = {
  title: string; when: string; keys: string[]
  /** מציג בשלב את רשימת הערים החיה כפי שהמתקשר שומע אותה, עם קישור למסך המוקדים */
  cityList?: boolean
}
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
      { title: 'עומס חריג', when: 'רק כשהפניות לנדרים נעצרו זמנית בגלל עומס: נשמעת במקום התפריט, ואז ניתוק', keys: ['overload_notice'] },
      { title: 'פתיחה', when: 'בכל שיחה, לפי הסדר: הודעה זמנית, ברכה, התפריט. הודעה ריקה מדולגת', keys: ['awaiting_fix_notice', 'temp_notice', 'welcome', 'menu'] },
      { title: 'הקשה שגויה', when: 'כשמקישים מספר שאינו בתפריט (פעילים רק 1, 2, 9). אחריה התפריט חוזר', keys: ['invalid'] },
    ],
    // מקש 3 למוקד מורשה הוסר מהתפריט (#589): הטעינה החודשית רצה אוטומטית.
    legacy: ['centerMenu'],
  },
  {
    id: 'main/notice', press: '9', name: 'הודעה כללית', how: 'תפריט ראשי · 9, ואז ניתוק', source: 'menu',
    stages: [{ title: 'ההודעה', when: 'מושמעת במלואה ואחריה השיחה מסתיימת', keys: ['notice'] }],
  },
  {
    id: 'main/holidays', press: '1', name: 'חלוקות חגים', how: 'תפריט ראשי · 1', source: 'holiday',
    // 🔴 הסדר כאן = סדר ההשמעה בשלב הנוכחי (בחירת מוקדים, חנוכה תשפ"ז): מקש 1 בחירת מוקד, מקש 2 זכאות.
    stages: [
      { title: 'בכניסה לשלוחה: משפחה שנדחתה', when: 'מ-16.12, לפי מספר המתקשר, לפני התפריט. נדחה אוטומטית (סדר הדורות): ההודעה ואחריה התפריט הרגיל, ואפשר לשייך כרטיס. נדחה ידנית: "הרישום נדחה" עם הסיבה מהכרטסת, וניתוק', keys: ['lineage_fault_notice', 'family_rejected_reason', 'family_rejected_noreason'] },
      { title: 'שלב "החלוקה פתוחה": פתיחת השלוחה', when: 'מ-06.12: תפריט 4 מקשים — 1 שיוך כרטיס, 2 המוקד וימי החלוקה, 3 כתובת המייל, 4 שובר בפקס', keys: ['phase_menu_dist'] },
      { title: 'שלב "החלוקה פתוחה" · מקש 1 שיוך כרטיס', when: 'רק מהטלפון הרשום, ואז ת״ז של הבעל או האשה', keys: ['card_phone_unknown', 'activation_ask_id', 'activation_ask_id_single'] },
      { title: 'שלב "החלוקה פתוחה" · מקש 2 המוקד שלכם', when: 'זיהוי לפי הטלפון (ת״ז רק בטלפון משותף או לא מזוהה), ואז המוקד, הכתובת והימים בשבוע — משפט מוקלט לכל מוקד — והאזהרה', keys: ['center_ask_id', 'center_ask_id_multi', 'center_postponed', 'center_assigned', 'center_strict_warning', 'center_none'] },
      { title: 'שלב "החלוקה פתוחה" · מקש 3 כתובת המייל', when: 'ת״ז, ואז תחילת הכתובת והדומיין בקול רגיל', keys: ['email_ask_id', 'email_sent_to', 'email_will_send', 'email_none'] },
      { title: 'שלב "החלוקה פתוחה" · מקש 5 השובר במייל', when: 'זיהוי כמו במקש 2, שליחת השובר למייל הרשום, והסבר על מייל עם ת״ז בנושא לתיבת החגים', keys: ['mailv_ask_id', 'mailv_ask_id_multi', 'mailv_sent', 'mailv_no_email', 'mailv_failed'] },
      { title: 'פתיחת השלוחה: שלב בחירת המוקדים', when: 'זה מה שנשמע עכשיו: מקש 1 בחירת מוקד, מקש 2 זכאות. מקשים 3, 4 ו-5 פעילים אבל לא מוכרזים', keys: ['phase_menu_centers'] },
      { title: 'מקש 1 · בחירת מוקד: זיהוי', when: 'הקשת ת״ז, ואז סירוב למי שאינו בסטטוס ממתין, מאושר או ממתין למסמכים', keys: ['centers_ask_id', 'id_invalid', 'not_found', 'phase_not_registered', 'centers_deep_review', 'centers_not_pending', 'family_rejected'] },
      { title: 'מקש 1 · בחירת מוקד: סירובים', when: 'בחירה סגורה, מועד שחלף, או מי שכבר בחר (ואז מוקראים פרטי המוקד שלו)', keys: ['centers_closed', 'pending_approval', 'centers_deadline_over', 'center_already', 'center_hours_later'] },
      { title: 'מקש 1 · בחירת מוקד: רשימת הערים', when: 'נשמע ברצף בסדר הזה. מיד אחריו המערכת מקריאה בעצמה "ל[עיר] הקישו [מספר]" לפי מספר העיר במסך המוקדים. בעיר עם כמה מוקדים מוקראת גם רשימת המוקדים', keys: ['identify', 'centers_intro', 'centers_countdown', 'ask_city_intro', 'ask_city_item'], cityList: true },
      { title: 'מקש 1 · בחירת מוקד: מוקדים בעיר', when: 'רק בעיר עם יותר ממוקד אחד: כל מוקד נקרא עם מספר לפי סדרו בעיר', keys: ['ask_center_item'] },
      { title: 'מקש 1 · בחירת מוקד: אישור וסיום', when: 'מוקד מלא, אישור הבחירה (1 אישור), ואחרי השמירה שתי הודעות ברצף. בלי הקשה או 2: ביטול', keys: ['center_full', 'center_confirm', 'center_success_lock', 'center_voucher_notice', 'cancelled'] },
      { title: 'מקש 2 · בדיקת זכאות', when: 'זיהוי ת״ז ותאריך לידה, ואז הסטטוס', keys: [
        'elig_already_registered', 'elig_registered_pending', 'elig_can_apply', 'elig_registration_passed',
        'not_registered_dist', 'eligible_yes', 'eligible_pending'] },
      { title: 'מקש 3 · המוקד שלי', when: 'לא מוכרז עכשיו. מי שעוד לא בחר עובר לבחירת מוקד', keys: [
        'center_none', 'center_none_redirect', 'center_yours', 'center_update_later', 'card_center_ended'] },
      { title: 'מקש 4 · הודעות כלליות', when: 'לא מוכרז עכשיו. מושמע ואז ניתוק', keys: ['general_announcements'] },
      { title: 'מקש 5 · שובר בפקס', when: 'לא מוכרז עכשיו', keys: ['fax_birth_mismatch', 'fax_birth_unknown', 'fax_not_found', 'fax_not_registered', 'fax_greeting', 'fax_warning', 'fax_queued', 'fax_ask_number', 'fax_invalid_number', 'fax_sent', 'fax_failed', 'fax_no_center', 'fax_blocked', 'fax_already_today'] },
      { title: 'שלבים אחרים: פתיחת השלוחה', when: 'רישום פתוח, הכנה, חלוקה פעילה, או חלוקה שלא נפתחה. בהם התפריט מכריז 1 עד 5', keys: ['phase_menu_open', 'phase_menu_setup', 'phase_menu', 'phase_not_open'] },
      { title: 'שלב רישום פתוח · מקש 1 רישום', when: 'זיהוי לפי ת״ז, בדיקות זכאות, שאלות, והודעת סיום', keys: [
        'reg_ask_id_full', 'reg_id_not_found', 'not_eligible', 'reg_deep_review', 'reg_already_received',
        'reg_to_registration', 'reg_questions_notice', 'reg_ask_birth', 'reg_ask_birth_couple', 'reg_birth_no_match',
        'reg_ask_phone', 'reg_phone_mismatch', 'reg_ask_lineage', 'reg_ask_need', 'reg_declined',
        'reg_success_received', 'reg_final_plural', 'reg_goodbye', 'failed'] },
      { title: 'שלב חלוקה פעילה · מקש 3 ושיוך כרטיס', when: 'פרטי החלוקה, ושיוך כרטיס נדרים במקש 1', keys: [
        'phase_dist_details', 'phase_card_prompt', 'card_already', 'card_pickup_closed', 'card_pickup_ended', 'card_phone_unknown', 'card_ask_id_multi',
        'card_id_not_on_phone', 'card_no_center', 'card_deep_review', 'awaiting_fix', 'center_postponed', 'card_center_not_open', 'card_ask', 'card_invalid', 'card_readback', 'card_success', 'card_failed', 'card_ready'] },
      { title: 'חלוקה בלי שלבים ("טלפון בלבד" או מצב תשרי)', when: 'רק כשאין חלוקה בשלבים', keys: ['reg_main_menu', 'main_menu', 'ask_id', 'ask_confirm', 'success', 'already', 'closed'] },
    ],
    // ask_region/ask_city/ask_center: את רשימות האזורים, הערים והמוקדים הקוד מקריא בעצמו, והנוסחים האלה לא מושמעים.
    legacy: ['ask_region', 'ask_city', 'ask_center', 'identify_intro', 'center_success', 'reg_notice', 'reg_welcome', 'reg_ask_id', 'reg_birth_mismatch', 'reg_success_pending', 'reg_to_centers', 'reg_center_later', 'reg_already_registered', 'phase_closed_wait'],
  },
  {
    id: 'main/maternity', press: '2', name: 'יולדות', how: 'תפריט ראשי · 2', source: 'maternity',
    stages: [
      { title: 'זיהוי לפי הטלפון', when: 'ברכה אישית לפי הטלפון, או הסבר למה אי אפשר להמשיך', keys: ['identify', 'welcome', 'welcome_card_exists', 'not_found', 'no_birth', 'pending_approval', 'card_not_allocated', 'card_already_linked'] },
      { title: 'תפריט השוברים', when: 'רק כשיש שובר זמין: 1 חיבור כרטיס, 2 שוברים במייל, 3 שוברים בפקס', keys: ['service_menu', 'voucher_none', 'voucher_failed'] },
      { title: 'שוברים במייל (מקש 2)', when: 'שליחה לכתובת הרשומה', keys: ['voucher_email_sent', 'voucher_no_email'] },
      { title: 'שוברים בפקס (מקש 3)', when: 'תעודת זהות, מספר פקס ושליחה', keys: ['voucher_ask_id', 'voucher_id_mismatch', 'voucher_ask_fax', 'voucher_fax_invalid', 'voucher_fax_sent', 'voucher_fax_queued', 'voucher_fax_already_today'] },
      { title: 'מספר כרטיס', when: 'הקשת 16 ספרות, הקראה ואישור (1 אישור, 2 תיקון)', keys: ['ask_card', 'invalid_card', 'card_length', 'card_readback', 'no_card_found'] },
      { title: 'בחירת מוקד', when: 'רשימת המוקדים והקשת קוד', keys: ['center_intro', 'center_item', 'invalid_center'] },
      { title: 'תוצאה', when: 'חיבור הכרטיס, כשלים ושגיאות', keys: ['link_success', 'link_fail', 'not_in_nedarim', 'card_saved_no_center', 'system_error'] },
      { title: 'שיחה יוצאת: השוברים נשלחו למייל', when: 'יוצאת אוטומטית אחרי שליחת שוברים במייל, בין 9:00 ל-21:00. בלילה, בשבת ובחג נדחית לבוקר המותר הבא', keys: ['voucher_call'] },
    ],
  },
  {
    id: 'main/center-load', press: '—', name: 'טעינת מוקד', how: 'אין מקש שמוביל לכאן: הוסרה מהתפריט, והטעינה החודשית רצה אוטומטית',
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
    id: 'kvitel/menu', press: '—', name: 'קוויטלאך וחלוקת הש"ס', how: 'קו נפרד, כל שיחה נכנסת',
    stages: [],
    fixed: [
      { where: 'פתיחה', text: 'שלום וברכה, הגעתם להיכל החתם סופר. לשליחת קוויטל לציון הקדוש הקישו 1. להצטרפות לחלוקת הש"ס לקראת יום ההילולא של מרן החתם סופר, הקישו 2. (כל עוד חלוקת הש"ס סגורה — רק בודקים שומעים את התפריט, וכל השאר נכנסים ישר לקוויטל)' },
      { where: 'קוויטל (1)', text: 'כמו השלוחה הישנה: שמות שמורים — 1 לשליחתם, 2 להקלטה חדשה. ההקלטה מתומללת ונכנסת "לבדיקה" במסך הקוויטלאך' },
      { where: 'ש"ס — ת"ז', text: 'חלוקת הש"ס. לומדים ומסיימים את הש"ס עד יום ההילולא, כ"ה בתשרי. הקישו את מספר תעודת הזהות שלכם, ובסיומו סולמית.' },
      { where: 'ש"ס — נרשם חדש', text: 'אמרו אחרי הצליל את שמכם הפרטי ושם המשפחה · שמעתי: [תמלול]. לאישור 1, להקלטה מחדש 2 · מספר הטלפון שלכם הוא [ספרות] · אמרו את שם עיר המגורים · עיר המגורים: [עיר]' },
      { where: 'ש"ס — לומד מוכר', text: 'שלום [שם]. קיבלתם על עצמכם ללמוד: [רשימה]. לבחירת לימוד 1, לביטול 2 (רק מהטלפון הרשום), לשמיעה חוזרת 3, לסיום 9' },
      { where: 'ש"ס — בחירה', text: 'בחרו סדר (1–6) · מספר המסכת · המסכת כולה 1, דפים 2, מסכת אחרת 3 · הדף הראשון · הדף האחרון (סולמית = דף אחד) · בחרתם [מסכת מדף עד דף], סך הכל [N] דפים. לאישור 1' },
      { where: 'ש"ס — שגיאות', text: 'במסכת [X] יש דפים [א] עד [ב] בלבד · חלק מהדפים האלה כבר נלקחו. הדפים הפנויים: [...] · כל דפי מסכת [X] כבר נלקחו · חלוקת הש"ס תיפתח בקרוב' },
    ],
  },
  {
    id: 'matchmakers/menu', press: '—', name: 'כנס שדכנים', how: 'קו נפרד, כל שיחה נכנסת',
    stages: [],
    fixed: [
      { where: 'פתיחה', text: 'שלום וברכה, הינכם מועברים לרישום. לכניסה לרישום הקישו 1.' },
      { where: 'נייד', text: 'הזן מספר נייד וסולמית לסיום, או הקש סולמית לשמירת הנייד שממנו התקשרתם כעת.' },
      { where: 'שם ועיר', text: 'הקלט בקול ברור שם משפחה ופרטי, ולסיום סולמית. · הקלט בקול ברור את עיר המגורים שלכם, ולסיום סולמית.' },
      { where: 'תקנון', text: 'הקראת התקנון (נערך במלגות שדכנים) · לאישור התקנון הקישו 1.' },
      { where: 'צינתוקים', text: 'פרטי הכינוס, מיקומו וזמנו, יימסרו לכם בצינתוק ובהודעה קולית לנייד. לאישור קבלת צינתוקים והודעות מהמערכת הקישו 1.' },
      { where: 'סיום', text: 'ההרשמה נקלטה בהצלחה. שלום · נרשמת כבר במערכת בהצלחה. שלום · התקנון לא אושר, ולכן ההרשמה לא נקלטה. שלום · לא אושרה קבלת צינתוקים מהמערכת, ולכן ההרשמה לא נקלטה. שלום' },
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
