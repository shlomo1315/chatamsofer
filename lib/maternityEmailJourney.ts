// ─────────────────────────────────────────────────────────────────────────────
// מסלול היולדת: כל מייל שיוצא מאגף היולדות, לפי השלב בתיק ואופן השליחה.
//
// ⚠️ זו אינה רשימה מקבילה לקטלוג: כל שורה מפנה למייל ב-lib/emailCatalog.ts
// (catalogId), ושם/טריגר/נמען נלקחים משם. כאן נוספים רק שלב, אופן שליחה,
// צרופות ואיך למצוא את המייל ביומן המיילים (sent_emails).
//
// בדיקה (maternityEmailJourney.test.ts) מוודאת שכל מייל בקבוצות היולדות
// בקטלוג שייך לשלב, כך שמייל חדש ביולדות לא ייעלם מהלשונית בשקט.
//
// ⚠️ מודול טהור (בלי שרת) — נטען גם בדפדפן.
// ─────────────────────────────────────────────────────────────────────────────
import { EMAIL_CATALOG, specById, type EmailGroup } from './emailCatalog'

export type JourneyStage = 1 | 2 | 3 | 4 | 5 | 6 | 7
export type SendMode = 'auto' | 'scheduled' | 'manual' | 'staff'
/** yes = במסך "הודעות מייל" · auto = במסך המענה האוטומטי · cfg = רק הימים בהגדרות · no = קבוע בקוד */
export type EditKind = 'yes' | 'auto' | 'cfg' | 'no'
/** היכן נרשמת כל שליחה. none = לא נרשמת בשום יומן. */
export type LogSource = 'sent_emails' | 'auto_reply_log' | 'none'

/** קבוצות הקטלוג שכל המיילים בהן שייכים ליולדות. */
export const MATERNITY_GROUPS: EmailGroup[] = ['maternity', 'gratitude']

export const STAGES: { k: JourneyStage; name: string; desc: string }[] = [
  { k: 1, name: 'הגשת הבקשה', desc: 'מה מקבלת יולדת ברגע שהגישה בקשה, בפורטל או במייל.' },
  { k: 2, name: 'בירור והשלמות', desc: 'כשחסר משהו בתיק: מסמך, שם התינוק או תשובה לשאלה.' },
  { k: 3, name: 'החלטה', desc: 'אישור עם שוברים, דחייה עם סיבה, או ביטול אישור.' },
  { k: 4, name: 'כרטיס מזון', desc: 'טעינת הכרטיס, המתנה למלאי, תזכורות איסוף ושוברים מעודכנים.' },
  { k: 5, name: 'בית החלמה', desc: 'עדכון שובר ההבראה ופרטי הכניסה של בית ההחלמה לפורטל.' },
  { k: 6, name: 'ברכה ומשוב', desc: 'אחרי הלידה: בקשת דברי ברכה, תזכורת, אישור קבלה, משוב ומכתב לנדיב.' },
  { k: 7, name: 'התראות לצוות', desc: 'מיילים פנימיים שמגיעים לתיבת המחלקה או למשרד, ולא ליולדת.' },
]

export const MODE_LABELS: Record<SendMode, string> = {
  auto: 'מיידי', scheduled: 'מתוזמן', manual: 'בלחיצת צוות', staff: 'לצוות',
}
export const MODE_DESC: Record<SendMode, string> = {
  auto: 'נשלח מעצמו ברגע שקורה משהו בתיק',
  scheduled: 'נשלח מעצמו אחרי מספר ימים, אם התנאי עדיין מתקיים',
  manual: 'נשלח רק כשמישהו מהצוות לוחץ על כפתור',
  staff: 'התראה פנימית לתיבת המחלקה או למשרד',
}

export interface JourneyEntry {
  /** מזהה יציב וייחודי. בדרך כלל זהה ל-catalogId; לגרסה של אותו מייל: id__variant. */
  key: string
  catalogId: string
  stage: JourneyStage
  mode: SendMode
  /** שליחה חד-פעמית שלא חוזרת. */
  once?: boolean
  /** האם הנמען הוא היולדת (לספירה בראש המסך). */
  toMother: boolean
  /** התיבה השולחת, לתצוגה. */
  from: string
  attachments: string[]
  attNote?: string
  /** היכן בקוד המייל נבנה ונשלח. */
  src: string
  edit: EditKind
  editNote?: string
  /** המייל משותף למחלקות אחרות — הספירה ביומן כוללת גם אותן. */
  shared?: string
  /** כותרת/טריגר לגרסה (variant) שאינה רשומה בנפרד בקטלוג. */
  title?: string
  trigger?: string
  /** שדה הנושא בקטלוג (ברירת מחדל: subject). */
  subjectKey?: string
  /** נושא שנבנה בקוד, כשאין לו שדה בקטלוג. {…} = חלק משתנה. */
  subject?: string
  /** ערכים קבועים למשתנים בנושא (למשל {סוג} = "בקשת הבראה ליולדת"). */
  subjectVars?: Record<string, string>
  /** דפוסי ilike מפורשים ליומן, במקום הגזירה מהנושא. */
  match?: string[]
  /** הנושא עשוי להופיע עם קידומת (למשל "Re:" בהמשך השרשור). */
  matchAnyPrefix?: boolean
  log?: LogSource
  logNote?: string
}

const IGUD = 'igud@'
const Y = 'y@'
const SHARED_IGUD = 'אותו מייל יוצא גם בבקשות הלוואה, סיוע ורישום. הספירה ביומן כוללת את כולן.'

export const MATERNITY_JOURNEY: JourneyEntry[] = [
  // ── 01 הגשת הבקשה ──
  { key: 'request_received', catalogId: 'request_received', stage: 1, mode: 'auto', toMother: true, from: IGUD,
    attachments: [], edit: 'yes', subjectVars: { 'סוג': 'בקשת הבראה ליולדת' },
    src: 'app/api/portal/birth-request/route.ts · lib/emailRequestIntake.ts',
    shared: 'אותה תבנית יוצאת גם בבקשות הלוואה וסיוע. כאן נספרות רק שליחות של בקשת לידה (לפי הנושא).' },
  { key: 'auto_reply_maternity', catalogId: 'auto_reply_maternity', stage: 1, mode: 'auto', toMother: true, from: Y,
    attachments: [], edit: 'auto', src: 'lib/autoReplySender.ts · lib/autoReplyConfig.ts', log: 'auto_reply_log',
    logNote: 'המענה האוטומטי לא נרשם ביומן המיילים אלא ביומן המענים (auto_reply_log), ולכן אין שם נמען מלא ותוכן.' },
  { key: 'email_intake_rejected', catalogId: 'email_intake_rejected', stage: 1, mode: 'auto', toMother: true, from: IGUD,
    attachments: [], edit: 'yes', src: 'lib/emailRequestIntake.ts',
    subject: 'בקשת לידה לא נקלטה — היכל החתם סופר', match: ['בקשת לידה% לא נקלטה — היכל החתם סופר'],
    shared: 'אותה תבנית יוצאת גם בבקשות אחרות שנשלחו במייל. כאן נספרות רק בקשות לידה ולידה שקטה.' },
  { key: 'request_blocked_rejected', catalogId: 'request_blocked_rejected', stage: 1, mode: 'auto', toMother: true, from: IGUD,
    attachments: [], edit: 'yes', src: 'lib/emailTemplates.ts · requestBlockedRejectedEmail', shared: SHARED_IGUD },

  // ── 02 בירור והשלמות ──
  { key: 'maternity_inquiry', catalogId: 'maternity_inquiry', stage: 2, mode: 'manual', toMother: true, from: Y,
    attachments: [], edit: 'no', src: 'lib/maternityInquiry.ts', matchAnyPrefix: true },
  { key: 'docs_pending', catalogId: 'docs_pending', stage: 2, mode: 'manual', toMother: true, from: IGUD,
    attachments: [], edit: 'yes', src: 'app/api/admin/maternity/docs-fix/route.ts', shared: SHARED_IGUD },
  { key: 'name_fix', catalogId: 'name_fix', stage: 2, mode: 'manual', toMother: true, from: Y,
    attachments: [], edit: 'no', src: 'app/api/admin/maternity/send-name-fix/route.ts · lib/nameFixMail.ts' },
  { key: 'name_fix_reminder', catalogId: 'name_fix_reminder', stage: 2, mode: 'scheduled', toMother: true, from: Y,
    attachments: [], edit: 'no', src: 'app/api/cron/name-reminders/route.ts · lib/nameFixMail.ts' },

  // ── 03 החלטה ──
  { key: 'birth_approved', catalogId: 'birth_approved', stage: 3, mode: 'auto', toMother: true, from: Y,
    attachments: ['שובר הבראה', 'שובר כרטיס מזון *', 'דף הנחיות *'], attNote: '* רק אם ביקשה כרטיס ויש מלאי במוקד',
    edit: 'yes', src: 'app/api/admin/request-approved/route.ts' },
  { key: 'birth_rejected', catalogId: 'birth_rejected', stage: 3, mode: 'auto', toMother: true, from: Y,
    attachments: [], edit: 'yes', src: 'app/api/admin/request-rejected/route.ts' },
  { key: 'birth_approval_retracted', catalogId: 'birth_approval_retracted', stage: 3, mode: 'auto', toMother: true, from: Y,
    attachments: [], edit: 'no', src: 'lib/unloadExpired.ts · runUnloadUnapproved' },

  // ── 04 כרטיס מזון ──
  { key: 'maternity_card', catalogId: 'maternity_card', stage: 4, mode: 'auto', toMother: true, from: Y,
    attachments: [], edit: 'yes', src: 'lib/maternityCards.ts' },
  { key: 'card_stock_replenished', catalogId: 'card_stock_replenished', stage: 4, mode: 'auto', toMother: true, from: Y,
    attachments: ['שובר כרטיס מזון'], edit: 'yes', src: 'lib/cardVoucherNotify.ts' },
  { key: 'card_pickup_reminder_1', catalogId: 'card_pickup_reminder_1', stage: 4, mode: 'scheduled', toMother: true, from: Y,
    attachments: [], edit: 'cfg', src: 'lib/scheduledMailSenders.ts · cardPickupReminderEmail' },
  { key: 'card_pickup_reminder_2', catalogId: 'card_pickup_reminder_2', stage: 4, mode: 'scheduled', toMother: true, from: Y,
    attachments: [], edit: 'cfg', src: 'lib/scheduledMailSenders.ts · cardPickupReminderEmail' },
  { key: 'maternity_vouchers_update', catalogId: 'maternity_vouchers_update', stage: 4, mode: 'manual', toMother: true, from: Y,
    attachments: ['שובר כרטיס מזון *', 'שובר הבראה *'], attNote: '* לפי מה שהמזכירות בחרה בתיק',
    edit: 'no', src: 'app/api/admin/maternity/send-vouchers/route.ts · lib/maternityStaticEmails.ts' },
  { key: 'maternity_validity_vouchers', catalogId: 'maternity_validity_vouchers', stage: 4, mode: 'manual', once: true, toMother: true, from: Y,
    attachments: ['שובר הבראה', 'שובר כרטיס מזון', 'דף הנחיות'], attNote: 'לפי מה שהיה בתיק באותו יום',
    edit: 'no', src: 'app/api/cron/resend-validity-vouchers/route.ts · lib/maternityStaticEmails.ts' },

  // ── 05 בית החלמה ──
  { key: 'recovery_voucher_update', catalogId: 'recovery_voucher_update', stage: 5, mode: 'auto', toMother: true, from: Y,
    attachments: ['שובר הבראה מעודכן'], edit: 'no',
    editNote: 'היה רשום בקטלוג בלי חיבור לעריכה, ולכן מוסתר ממסך "הודעות מייל". הנוסח קבוע בקוד.',
    src: 'lib/sendRecoveryVoucher.ts · lib/maternityStaticEmails.ts' },
  { key: 'portal_credentials', catalogId: 'portal_credentials', stage: 5, mode: 'manual', toMother: false, from: Y,
    attachments: [], edit: 'yes', subjectVars: { 'פורטל': 'פורטל בית ההחלמה — {בית}' },
    src: 'app/api/admin/maternity/send-portal-email/route.ts',
    shared: 'אותה תבנית יוצאת גם לגורם המבצע בהלוואות. כאן נספרות רק שליחות לבתי החלמה.' },

  // ── 06 ברכה ומשוב ──
  { key: 'gratitude_request', catalogId: 'gratitude_request', stage: 6, mode: 'scheduled', toMother: true, from: Y,
    attachments: ['דף ברכה להדפסה'], edit: 'yes', src: 'lib/scheduledMailSenders.ts' },
  { key: 'gratitude_request__reminder', catalogId: 'gratitude_request', stage: 6, mode: 'scheduled', toMother: true, from: Y,
    attachments: ['דף ברכה להדפסה'], edit: 'yes', src: 'lib/scheduledMailSenders.ts', subjectKey: 'subject_reminder',
    title: 'תזכורת: דברי ברכה', trigger: 'יומיים אחרי הבקשה, רק אם עדיין לא התקבל מכתב',
    editNote: 'נערך יחד עם "בקשת דברי ברכה לנדיב" (שורת הנושא והטקסט של התזכורת).' },
  { key: 'gratitude_received', catalogId: 'gratitude_received', stage: 6, mode: 'auto', toMother: true, from: Y,
    attachments: ['עותק מעוצב של המכתב'], edit: 'yes', src: 'lib/inboundGratitude.ts' },
  { key: 'recovery_feedback', catalogId: 'recovery_feedback', stage: 6, mode: 'scheduled', toMother: true, from: Y,
    attachments: [], edit: 'yes', src: 'lib/scheduledMailSenders.ts' },
  { key: 'gratitude_donor_letter', catalogId: 'gratitude_donor_letter', stage: 6, mode: 'manual', toMother: false, from: Y,
    attachments: ['המכתב כ-PDF'], edit: 'no', src: 'app/api/admin/gratitude/[id]/send · send-bulk · [id]/shared.ts',
    editNote: 'בשליחה מרוכזת אפשר לבחור תיבה שולחת אחרת.' },

  // ── 07 התראות לצוות ──
  { key: 'recovery_realized', catalogId: 'recovery_realized', stage: 7, mode: 'staff', toMother: false, from: Y,
    attachments: [], edit: 'yes', subject: 'מימוש זכאות החלמה · {שם היולדת} · {בית ההחלמה}',
    src: 'app/api/portal/recovery-amount/route.ts' },
  { key: 'recovery_edit_request', catalogId: 'recovery_edit_request', stage: 7, mode: 'staff', toMother: false, from: Y,
    attachments: [], edit: 'yes', subject: 'בקשת תיקון · {שם היולדת} · {בית ההחלמה}',
    src: 'app/api/portal/recovery-request-edit/route.ts' },
  { key: 'card_low_stock_alert', catalogId: 'card_low_stock_alert', stage: 7, mode: 'staff', toMother: false, from: Y,
    attachments: [], edit: 'no', src: 'lib/cardStockAlert.ts · lib/maternityStaticEmails.ts' },
  { key: 'maternity_load_audit_alert', catalogId: 'maternity_load_audit_alert', stage: 7, mode: 'staff', toMother: false, from: Y,
    attachments: [], edit: 'no', src: 'app/api/cron/maternity-load-audit/route.ts · lib/maternityStaticEmails.ts' },
  { key: 'unload_failed_alert', catalogId: 'unload_failed_alert', stage: 7, mode: 'staff', toMother: false, from: 'office@',
    attachments: [], edit: 'no', src: 'lib/unloadExpired.ts · checkUnloadFreshness', log: 'none',
    logNote: 'ההתראה נשלחת בלי רישום ביומן המיילים (skipLog), ולכן אין לה שליחות להצגה.' },
]

export function journeyEntry(key: string): JourneyEntry | undefined {
  return MATERNITY_JOURNEY.find(e => e.key === key)
}

/** מחזיר את הטקסט האפקטיבי של שדה (ערוך או ברירת מחדל). */
export type TextGetter = (emailId: string, fieldKey: string) => string

/**
 * הנושא לתצוגה: הנושא האפקטיבי (כולל עריכה) עם המשתנים הקבועים של השורה.
 * חלקים שמשתנים מתיק לתיק נשארים כ-{…}.
 */
export function journeySubject(e: JourneyEntry, getText: TextGetter, override?: string | null): string {
  let s = override ?? e.subject ?? getText(e.catalogId, e.subjectKey ?? 'subject')
  for (const [k, v] of Object.entries(e.subjectVars ?? {})) s = s.split(`{${k}}`).join(v)
  return s
}

/** דפוסי ilike לחיפוש השליחות ביומן. כל {…} הופך ל-% וסימני ilike מוברחים. */
export function subjectPatterns(e: JourneyEntry, getText: TextGetter, override?: string | null): string[] {
  if (e.match?.length) return e.match
  const subject = journeySubject(e, getText, override)
  const escaped = subject.replace(/[\\%_]/g, c => `\\${c}`).replace(/\{[^}]*\}/g, '%')
  return [(e.matchAnyPrefix ? '%' : '') + escaped]
}

/** שורה מוכנה לתצוגה — נבנית בשרת ומועברת לדפדפן. */
export interface JourneyRow extends JourneyEntry {
  displayTitle: string
  displayTrigger: string
  recipient: string
  displaySubject: string
}

export function buildJourneyRows(getText: TextGetter, overrides: Record<string, string | null | undefined> = {}): JourneyRow[] {
  return MATERNITY_JOURNEY.map(e => {
    const spec = specById(e.catalogId)
    return {
      ...e,
      displayTitle: e.title ?? spec?.title ?? e.key,
      displayTrigger: e.trigger ?? spec?.trigger ?? '',
      recipient: spec?.recipient ?? '',
      displaySubject: journeySubject(e, getText, overrides[e.key]),
    }
  })
}

/** מיילים בקבוצות היולדות שאינם במסלול — אמור להיות ריק (נבדק בבדיקה). */
export function unmappedMaternityEmails(): string[] {
  const mapped = new Set(MATERNITY_JOURNEY.map(e => e.catalogId))
  return EMAIL_CATALOG.filter(s => MATERNITY_GROUPS.includes(s.group) && !mapped.has(s.id)).map(s => s.id)
}
