import type { SectionKey } from '@/types'

// ─────────────────────────────────────────────────────────────────────────────
// רישום הטבלאות שהעוזר רשאי לקרוא.
//
// זה מקור האמת היחיד. כלי query_data גנרי שואל *דרך* הרישום הזה, ולכן:
//   • כדי לחשוף מחלקה חדשה לעוזר — מוסיפים כאן שורה אחת. זה הכל.
//   • טבלה שאינה כאן — העוזר לא יכול לגעת בה. גם אם יבקש במפורש.
//
// perm=null פירושו "פתוח לכל איש צוות מחובר" (למשל תיבת המייל, שאינה אגף).
// ─────────────────────────────────────────────────────────────────────────────

export interface TableSpec {
  /** שם הטבלה במסד */
  table: string
  /** שם בעברית — מה שהעוזר והמשתמש רואים */
  label: string
  /** הרשאת הצפייה הנדרשת. null = כל איש צוות מחובר. */
  perm: SectionKey | null
  /** תיאור לעוזר: מה יש בטבלה ומתי להשתמש בה */
  about: string
  /** העמודות שמותר להחזיר. הגנה מפני חשיפת שדות רגישים. */
  columns: string[]
  /** עמודת התאריך לסינון "בטווח X ימים" */
  dateCol?: string
  /** עמודות שאפשר לחפש בהן טקסט חופשי */
  searchCols?: string[]
  /** עמודת הסטטוס, אם יש */
  statusCol?: string
  /** קשר למשפחה — כדי לצרף שם בעלים לרשומה */
  joinBeneficiary?: boolean
  /** טבלה קשורה שמצורפת לכל רשומה (תחביר embed של PostgREST), למשל שם הפרשה למשלוח גיליון */
  join?: string
  /**
   * מסלול המסך במערכת, עם {id} כמציין מקום.
   * מאפשר לעוזר לצרף לתשובה כפתור שמוביל ישירות לכרטסת.
   */
  route?: string
}

export const TABLES: TableSpec[] = [
  {
    table: 'beneficiaries',
    label: 'משפחות רשומות',
    perm: 'beneficiaries',
    about: 'כל המשפחות הרשומות באיגוד הצאצאים: פרטים אישיים, כתובת, ילדים, תאריך לידה (birth_date — לחישוב גיל), סטטוס אישור הרישום, שיוך לעץ הדורות. לשאלת גיל של אדם רשום — חשב מ-birth_date.',
    columns: ['id', 'family_name', 'full_name', 'spouse_name', 'id_number', 'spouse_id_number', 'phone', 'email', 'city', 'address', 'marital_status', 'birth_date', 'spouse_birth_date', 'children_count', 'children', 'eligibility_status', 'rejection_reason', 'lineage_node_id', 'created_at'],
    dateCol: 'created_at',
    // 🔴 email ו-phone בחיפוש: פנייה מזוהה בפועל לפי כתובת המייל או הטלפון
    // שממנה היא הגיעה, ולא לפי שם. בלעדיהם שאלה כמו "האם chedva@... נרשמה
    // לחלוקת חגים" לא החזירה דבר, העוזר ניסה שוב ושוב ושרף את שישה סבבי
    // הכלים — ואז ענה "השאלה מורכבת מדי", כלומר תלה את הכשל בשאלה ולא בכלי.
    searchCols: ['family_name', 'full_name', 'spouse_name', 'city', 'email', 'phone'],
    route: '/admin/beneficiaries/{id}',
    statusCol: 'eligibility_status',
  },
  {
    table: 'distributions',
    label: 'חלוקות חגים',
    perm: 'distributions',
    about: 'מסעי חלוקת חגים (תשרי/פסח וכו\'): שם החלוקה, שנה, החג, סכום למשפחה, תקציב כולל, תאריך החלוקה, האם הרישום פתוח, וסטטוס. הנרשמים לכל חלוקה נמצאים בטבלת "נרשמי חלוקה" (distribution_recipients).',
    columns: ['id', 'name', 'year', 'holiday', 'description', 'status', 'registration_open', 'amount_per_family', 'total_budget', 'distribution_date', 'created_at'],
    dateCol: 'created_at',
    searchCols: ['name', 'holiday'],
    statusCol: 'status',
  },
  {
    table: 'distribution_recipients',
    label: 'נרשמי חלוקה',
    perm: 'distributions',
    about: 'הנרשמים לחלוקת חגים — שורה לכל משפחה שנרשמה לחלוקה מסוימת. distribution_id מקשר לחלוקה, source = אופן הרישום (אתר/נדרים/שלוחה), approval_status = סטטוס האישור, amount = הסכום. פרטי המשפחה מצורפים דרך beneficiary. ⚠️ לשאלה "כמה נרשמו לחלוקה X" — count_data על טבלה זו עם סינון distribution_id, או פילוח לפי approval_status/source.\n'
      + '🔴 שלושה שלבים נפרדים, ואל תבלבל ביניהם — זו הטעות הנפוצה:\n'
      + '  1. נרשם — קיימת שורה כאן (registered_at). "האם X נרשם לחלוקת חגים" = האם יש שורה.\n'
      + '  2. שובץ למוקד — center_id מלא. center_source: chosen=המשפחה בחרה · auto=שובצה אוטומטית · admin=הוגדר במשרד.\n'
      + '  3. קיבל כרטיס ונטען — card_number (הכרטיס שויך) ואז load_status=loaded (הכסף נטען).\n'
      + '⚠️ הסדר קבוע: אין טעינה בלי שיוך כרטיס. מי שאין לו card_number פשוט טרם אסף כרטיס — זה **לא** כשל טעינה.\n'
      + '⚠️ load_status: loaded=נטען · failed=נכשל (load_error מפרט) · ריק=טרם נטען. card_link_error = למה שיוך הכרטיס נכשל.\n'
      + '🔴 load_status הוא מה שרשום אצלנו ואינו הוכחה שהכסף בנדרים: ב-17.09 נמצאו 4 משפחות עם loaded ובלי תלוש בנדרים (כרטסת כפולה בדרכונים). לבירור יתרה אמיתית — לפנות לנדרים, לא להסתמך על השדה הזה.',
    columns: ['id', 'distribution_id', 'source', 'registered_at', 'phone', 'notified_at', 'amount', 'beneficiary_id', 'approval_status', 'approved_at', 'card_number', 'card_linked_at', 'card_link_error', 'load_status', 'loaded_at', 'load_error', 'center_id', 'center_source', 'center_chosen_at', 'received_at'],
    dateCol: 'registered_at',
    statusCol: 'approval_status',
    joinBeneficiary: true,
  },
  {
    table: 'lineage_nodes',
    label: 'עץ הדורות',
    perm: 'lineage',
    about: 'שושלת (עץ הדורות) של החתם סופר. כל שורה היא אדם/ענף בעץ. generation = מספר הדור, parent_id = האב בעץ, relation = בן/חתן. משפחות רשומות משויכות דרך beneficiaries.lineage_node_id. ⚠️ לכל שאלה על אדם מסוים בעץ — כמה ילדים/נכדים/צאצאים יש לו, מי האב/האבות הקדמונים, מי האחים, באיזה דור, וכמה משפחות רשומות בענף שלו — השתמש בכלי lineage_tree (הוא יודע לטייל בעץ ולספור). query_data/count_data כאן מחזירים רק שורות שטוחות ולא סופרים צאצאים.',
    columns: ['id', 'name', 'generation', 'parent_id', 'relation', 'status', 'notes'],
    searchCols: ['name'],
    statusCol: 'status',
  },
  {
    table: 'maternity_aids',
    label: 'יולדות',
    perm: 'maternity',
    about: 'בקשות של יולדות לבית החלמה ו/או לכרטיס מזון: תאריך לידה, בית החלמה, כרטיס מזון, מוקד חלוקה, האם הגיעה לבית ההחלמה. ' +
      'wants_recovery / wants_food_card = מה ביקשה (false = לא ביקשה; ריק = ביקשה). card_load_status = loaded רק כשהכרטיס נטען בפועל. ' +
      '⚠️ ספירת כל הבקשות אינה ספירת כרטיסי מזון. לפילוח או ממוצע חודשי של בתי החלמה וכרטיסי מזון — רק הכלי maternity_monthly.',
    columns: ['id', 'birth_date', 'baby_name', 'baby_gender', 'recovery_home', 'recovery_arrived', 'recovery_nights', 'wants_recovery', 'wants_food_card', 'card_number', 'card_voucher_status', 'card_load_status', 'card_loaded_at', 'card_load_amount', 'six_weeks_end', 'status', 'created_at'],
    dateCol: 'created_at',
    statusCol: 'status',
    joinBeneficiary: true,
    route: '/admin/maternity/{id}',
  },
  {
    table: 'loans',
    label: 'הלוואות',
    perm: 'loans',
    about: 'בקשות הלוואה מהגמ"ח: סכום מבוקש ומאושר (בדולרים $), מספר תשלומים, מטרה. ' +
      'שלבי הביצוע: note_sent_at = נשלח שטר לחתימה · disbursed_at = בוצעה ההפקדה בפועל. ' +
      'rabbi_form_url = טופס אישור הרב החתום שהמבקש העלה.',
    columns: ['id', 'amount', 'approved_amount', 'installments', 'monthly_payment', 'purpose', 'note_sent_at', 'disbursed_at', 'rabbi_form_url', 'status', 'created_at'],
    dateCol: 'created_at',
    statusCol: 'status',
    joinBeneficiary: true,
    route: '/admin/loans/{id}',
  },
  {
    table: 'financial_aid_requests',
    label: 'סיוע רפואי',
    perm: 'financial_aid',
    about: 'בקשות סיוע רפואי: סיבת הבקשה, הסכום שאושר.',
    columns: ['id', 'reason', 'approved_amount', 'status', 'created_at'],
    dateCol: 'created_at',
    statusCol: 'status',
    joinBeneficiary: true,
    route: '/admin/financial-aid/{id}',
  },
  {
    table: 'widow_requests',
    label: 'אלמנות ויתומים',
    perm: 'widows',
    about: 'בקשות סיוע לאלמנות ויתומים.',
    columns: ['id', 'request_type', 'description', 'amount', 'status', 'created_at'],
    dateCol: 'created_at',
    statusCol: 'status',
    joinBeneficiary: true,
    route: '/admin/widows/{id}',
  },
  {
    table: 'card_centers',
    label: 'מוקדי חלוקת כרטיסים (יולדות)',
    perm: 'maternity',
    about: 'המוקדים שבהם היולדות אוספות את כרטיס המזון, כולל המלאי בכל מוקד. ⚠️ מוקדי היולדות בלבד — מוקדי חלוקות החגים הם טבלה אחרת (holiday_centers).',
    columns: ['id', 'name', 'city', 'address', 'stock', 'is_active', 'phone'],
    searchCols: ['name', 'city'],
  },
  {
    // 🔴 חסרה כאן לגמרי עד 17.09, ולכן לשאלה "באיזה מוקד נרשם X" לא הייתה
    // תשובה: distribution_recipients.center_id הצביע לטבלה שהעוזר לא הכיר,
    // והוא היה מחזיר מזהה UUID במקום שם המוקד.
    table: 'holiday_centers',
    label: 'מוקדי חלוקות החגים',
    perm: 'distributions',
    about: 'מוקדי איסוף הכרטיסים בחלוקות החגים (26 מוקדים: אופקים, אלעד, אשדוד, אזורים בבני ברק ובירושלים וכו\'). ⚠️ אלה **אינם** חנויות — החנויות שבהן ניתן לממש את הכרטיס מוגדרות בנדרים, לא כאן. distribution_recipients.center_id מקשר לטבלה זו; לשאלה "באיזה מוקד נרשם X" יש להחזיר את name ולא את המזהה.',
    columns: ['id', 'name', 'city', 'address', 'region', 'phone', 'hours', 'capacity', 'is_active'],
    searchCols: ['name', 'city', 'region'],
  },
  {
    table: 'holiday_center_openings',
    label: 'פתיחת/סגירת מוקד בחלוקה',
    perm: 'distributions',
    about: 'מתי כל מוקד נפתח לחלוקה ומתי סגר, לכל חלוקה בנפרד. pickup_open_at = המוקד החל לחלק · pickup_ended_at = סיים. ⚠️ שורה חסרה למוקד פירושה שהוא טרם נפתח כלל. ⚠️ מוקד שסגר אינו חוסם שיוך כרטיס שכבר נמסר ביד — רק קבלת כרטיס חדש.',
    columns: ['distribution_id', 'center_id', 'pickup_open_at', 'pickup_ended_at', 'capacity_override'],
    dateCol: 'pickup_open_at',
  },
  {
    table: 'recovery_homes',
    label: 'בתי החלמה',
    perm: 'maternity',
    about: 'רשימת בתי ההחלמה ליולדות.',
    columns: ['id', 'name', 'availability', 'report_email'],
    searchCols: ['name'],
  },
  {
    table: 'gratitude_letters',
    label: 'מכתבי ברכה לנדיב',
    perm: 'maternity',
    about: 'מכתבי הברכה שיולדות כתבו לנדיב שתמך בהן. source = מהיכן הגיע (טופס/מייל).',
    columns: ['id', 'body', 'source', 'created_at', 'maternity_aid_id'],
    dateCol: 'created_at',
  },
  {
    table: 'inbound_emails',
    label: 'דואר נכנס',
    perm: null,   // תיבת המייל אינה אגף — פתוחה לכל הצוות
    about: 'כל המיילים שהתקבלו במערכת, לפי תיבה (to_email). is_read = האם נקרא.',
    columns: ['id', 'subject', 'from_email', 'from_name', 'to_email', 'is_read', 'created_at'],
    dateCol: 'created_at',
    searchCols: ['subject', 'from_email'],
  },
  {
    table: 'sent_emails',
    label: 'דואר יוצא',
    perm: null,
    about: 'מיילים בודדים שהמערכת שלחה מהתיבות (תשובות, אישורים, הודעות). '
      + '🔴 הגיליונות השבועיים והניוזלטר **אינם** כאן: מייל גיליון נמצא ב-gilyonot_deliveries. היעדר מייל כאן אינו אומר שגיליון לא נשלח.',
    columns: ['id', 'subject', 'to_email', 'department', 'created_at'],
    dateCol: 'created_at',
    searchCols: ['subject', 'to_email'],
  },
  {
    table: 'gilyonot_issues',
    label: 'גיליונות שבועיים',
    perm: 'gilyonot',
    about: 'הגיליון השבועי לכל פרשה. status: draft=טיוטה · scheduled=מתוזמן · sending=בשליחה · sent=נשלח. total_count = מספר הנמענים.',
    columns: ['id', 'title', 'parasha', 'subject', 'status', 'scheduled_at', 'started_at', 'completed_at', 'total_count', 'created_at'],
    dateCol: 'created_at',
    searchCols: ['parasha', 'title', 'subject'],
    statusCol: 'status',
  },
  {
    table: 'gilyonot_deliveries',
    label: 'משלוחי גיליונות',
    perm: 'gilyonot',
    about: 'שורה לכל נמען בכל גיליון: האם הגיליון נשלח אליו, ומה קרה אחר כך. issue.parasha = הפרשה. '
      + 'status: sent=נשלח · pending=ממתין בתור · failed=נכשל (error מפרט). opened_at/open_count = נפתח, downloaded_at = הורד, bounced_at = חזר. '
      + '🔴 לשאלה "האם גיליון פרשה X נשלח ל-<מייל>" — חפש כאן לפי המייל (search). '
      + '⚠️ אין שורה לנמען = הוא לא היה ברשימה בזמן השליחה, או שהסיר את עצמו (unsubscribes) ולכן דולג.',
    columns: ['id', 'issue_id', 'email', 'status', 'attempts', 'error', 'sent_at', 'opened_at', 'open_count', 'downloaded_at', 'bounced_at', 'bounce_type'],
    dateCol: 'sent_at',
    searchCols: ['email'],
    statusCol: 'status',
    join: 'issue:gilyonot_issues(parasha, title)',
  },
  {
    table: 'gilyonot_subscribers',
    label: 'מנויי הגיליונות',
    perm: 'gilyonot',
    about: 'הרשימה הראשית של מנויי הגיליון. status: active=פעיל · unsubscribed=הוסר. source = מאיפה נרשם. '
      + '⚠️ מנוי פעיל שכתובתו מופיעה ב-unsubscribes (הסרה מקישור בניוזלטר) לא מקבל גיליונות.',
    columns: ['id', 'email', 'full_name', 'source', 'status', 'unsubscribed_at', 'created_at'],
    dateCol: 'created_at',
    searchCols: ['email', 'full_name'],
    statusCol: 'status',
  },
  {
    table: 'unsubscribes',
    label: 'הסרות מדיוור',
    perm: 'gilyonot',
    about: 'כתובות שהוסרו מכל הדיוור (ניוזלטר וגיליונות). reason: user=הסיר בעצמו · bounce=חזר · complaint=סימן כספאם · manual=הוסר ידנית.',
    columns: ['email', 'reason', 'created_at'],
    dateCol: 'created_at',
    searchCols: ['email'],
  },
  {
    table: 'campaigns',
    label: 'קמפיינים וניוזלטר',
    perm: 'newsletter',
    about: 'קמפייני דיוור: כמה נשלחו, כמה נפתחו, סטטוס.',
    columns: ['id', 'name', 'subject', 'status', 'sent_count', 'open_count', 'click_count', 'created_at'],
    dateCol: 'created_at',
    searchCols: ['name', 'subject'],
    statusCol: 'status',
  },
  {
    table: 'documents',
    label: 'מסמכים',
    perm: 'beneficiaries',
    about: 'מסמכים שהועלו על ידי המשפחות.',
    columns: ['id', 'doc_type', 'file_name', 'beneficiary_id', 'created_at'],
    dateCol: 'created_at',
  },
  {
    table: 'survey_responses',
    label: 'משוב בתי החלמה',
    perm: 'maternity',
    about: 'תשובות היולדות על טיב השירות בבית ההחלמה.',
    columns: ['id', 'scores', 'comment', 'created_at'],
    dateCol: 'created_at',
  },
]

export function tableByName(name: string): TableSpec | undefined {
  return TABLES.find(t => t.table === name)
}

// ─────────────────────────────────────────────────────────────────────────────
// מילון הסטטוסים. בלעדיו העוזר מציג "pending"/"active" גולמי, ומה גרוע יותר —
// אינו יודע ש-active ביולדות פירושו "מאושרת", ולכן סופר לא נכון.
// ─────────────────────────────────────────────────────────────────────────────
export const STATUS_HE: Record<string, Record<string, string>> = {
  beneficiaries: {
    pending: 'ממתין לאישור',
    approved: 'מאושר',
    rejected: 'נדחה',
    review: 'בבדיקה',
    docs_pending: 'ממתין להשלמת מסמכים',
    docs_returned: 'הוחזר תיקון — ממתין לבדיקה',
  },
  maternity_aids: {
    pending: 'ממתינה לאישור',
    active: 'מאושרת (פעילה)',
    completed: 'הסתיימה',
    cancelled: 'בוטלה',
  },
  loans: {
    // ⚠️ טיוטה שטרם הוגשה — המבקש הוריד את טופס אישור הרב וטרם החזירו
    // חתום. אינה מופיעה ברשימת ההלוואות ואינה ממתינה לטיפול הצוות.
    awaiting_rabbi_form: 'ממתינה לטופס אישור רב (טרם הוגשה)',
    pending: 'ממתינה לאישור',
    inquiry: 'בתהליך בירור מול המבקש',
    approved: 'אושרה (טרם בוצעה)',
    active: 'פעילה (בהחזר)',
    completed: 'הושלמה',
    rejected: 'נדחתה',
    defaulted: 'בפיגור',
  },
  financial_aid_requests: {
    pending: 'ממתינה לאישור',
    approved: 'אושרה',
    rejected: 'נדחתה',
  },
  widow_requests: {
    pending: 'ממתינה לאישור',
    approved: 'אושרה',
    rejected: 'נדחתה',
  },
  campaigns: {
    draft: 'טיוטה',
    scheduled: 'מתוזמן',
    sending: 'בשליחה',
    sent: 'נשלח',
    paused: 'מושהה',
  },
}

/** מילון הסטטוסים כטקסט להנחיה — כדי שהעוזר יתרגם נכון ולא ימציא. */
export function statusGuide(tables: TableSpec[]): string {
  const lines: string[] = []
  for (const t of tables) {
    const map = STATUS_HE[t.table]
    if (!map) continue
    const pairs = Object.entries(map).map(([k, v]) => `${k}=${v}`).join(' · ')
    lines.push(`  ${t.table}: ${pairs}`)
  }
  return lines.join('\n')
}

/** תיאור הטבלאות שהמשתמש רשאי לראות — נשלח למודל כדי שידע מה זמין לו. */
export function schemaFor(canView: (p: SectionKey) => boolean, isAdmin: boolean): string {
  const allowed = TABLES.filter(t => t.perm === null || isAdmin || canView(t.perm))
  if (!allowed.length) return '(אין לך הרשאות צפייה לאף נתון)'

  const tables = allowed.map(t => {
    const parts = [`• ${t.table} (${t.label}) — ${t.about}`]
    parts.push(`  עמודות: ${t.columns.join(', ')}`)
    if (t.statusCol) {
      const map = STATUS_HE[t.table]
      const vals = map ? ` (${Object.keys(map).join(' / ')})` : ''
      parts.push(`  עמודת סטטוס: ${t.statusCol}${vals}`)
    }
    if (t.searchCols?.length) parts.push(`  חיפוש טקסט ב: ${t.searchCols.join(', ')}`)
    return parts.join('\n')
  }).join('\n\n')

  const guide = statusGuide(allowed)
  if (!guide) return tables

  return `${tables}

## מילון הסטטוסים — תרגם תמיד לעברית, אל תציג ערך גולמי
${guide}

⚠️ שים לב: ביולדות ובהלוואות, "active" פירושו **מאושרת/פעילה** — לא "ממתינה".
"ממתינה לאישור" הוא תמיד pending בלבד.`
}
