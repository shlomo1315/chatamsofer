// דוגמאות מרונדרות של כל נוסחי המיילים — לבקרת איכות. כל פונקציה נקראת עם נתוני
// דמה ריאליים ומחזירה את ה-HTML המלא (בדיוק כפי שנשלח). משמש בדף בקרת המיילים.
import {
  benefitsLinkEmail, emailIntakeConfirmedEmail, requestBlockedRejectedEmail,
  emailIntakeRejectedEmail, weeklyLoansReportEmail, approvalEmail, existingContactEmail,
  registrationInviteEmail, docsPendingEmail, requestReceivedEmail, registrationReceivedEmail,
  financialAidInquiryEmail, financialAidReceivedEmail, financialAidDecisionEmail, loanApprovedEmail,
  birthApprovedEmail, birthRejectedEmail, maternityCardEmail, cardStockReplenishedEmail,
  portalCredentialsEmail, recoveryRealizedEmail, recoveryEditRequestEmail, gratitudeRequestEmail,
  recoveryFeedbackEmail, verifyCodeEmail, gratitudeReceivedEmail,
  bookFairOrderConfirmedEmail, bookFairOpenedEmail,
  greetByStatus, cardPickupReminderEmail, birthApprovalRetractedEmail,
} from '@/lib/emailTemplates'
import type { RenderedEmail } from '@/lib/emailReviewPage'
import { inquiryFirstEmailHtml, INQUIRY_SUBJECT } from '@/lib/maternityInquiry'
import { buildNameFixMail } from '@/lib/nameFixMail'
import {
  updatedVouchersEmail, validityVouchersEmail, recoveryVoucherUpdateEmail,
  lowStockEmail, loadAuditEmail, unloadFailedEmail,
} from '@/lib/maternityStaticEmails'
import { donorEmailHtml, DONOR_EMAIL_SUBJECT } from '@/app/api/admin/gratitude/[id]/shared'

const PORTAL = 'https://chasamsofer.co.il'

const SAMPLE_BEN = { family_name: 'כהן', full_name: 'ישראל כהן', id_number: '123456789', spouse_name: 'שרה כהן', marital_status: 'נשואים', phone: '050-1234567', city: 'בני ברק', children_count: 4 }
const SAMPLE_CENTERS = [{ name: 'מוקד בני ברק', city: 'בני ברק', address: 'רחוב חזון איש 5', pickup_days: 'ראשון-חמישי', pickup_hours: '09:00-14:00' }]

// כל מייל: כותרת (למי/מתי) + פונקציה שמייצרת אותו עם נתוני דמה.
// id — המפתח בלשונית "מיילים אוטומטיים" ביולדות (lib/maternityEmailJourney.ts).
// דוגמה בלי id מופיעה רק בבקרת המיילים הכללית.
const SAMPLES: { id?: string; title: string; recipient: string; trigger: string; build: () => { html: string; subject?: string } }[] = [
  { title: 'קישור להטבות והגשת בקשות', recipient: 'צאצא', trigger: 'לחיצה בפורטל / פנייה במייל',
    build: () => benefitsLinkEmail('משפחת כהן', PORTAL,
      [['שם מלא', 'ישראל כהן'], ['תעודת זהות', '123456789'], ['טלפון', '050-1234567']],
      [{ label: 'הגשת בקשת הלוואה', href: 'mailto:igud@chasamsofer.info?subject=hloavaa' }], 'נשואים',
      undefined, { open: true, name: 'חלוקת חג תשרי תשפ״ו' }) },
  { title: 'אישור הזמנה — יריד ספרים', recipient: 'לקוח היריד', trigger: 'אישור התשלום בחנות',
    build: () => bookFairOrderConfirmedEmail({
      orderNumber: 'YR-1042', customerName: 'ישראל כהן',
      items: [
        { title: 'משנה ברורה — מהדורת פאר', quantity: 1, lineTotalAgorot: 18_000 },
        { title: 'חומש עם רש״י', quantity: 2, lineTotalAgorot: 9_000 },
      ],
      itemsTotalAgorot: 27_000, shippingAgorot: 3_500, totalAgorot: 30_500,
      deliveryMethod: 'shipping', address: 'רחוב הרב קוק 10', cityName: 'בני ברק',
      trackingToken: 'ZXhhbXBsZS10b2tlbi1mb3ItcHJldmlldw',
    }) },
  { title: 'היריד נפתח — תזכורת', recipient: 'נרשמי התזכורת', trigger: 'פתיחת היריד',
    build: () => bookFairOpenedEmail() },
  { title: 'אישור קליטת פנייה במייל', recipient: 'פונה', trigger: 'קליטת בקשה במייל',
    build: () => emailIntakeConfirmedEmail('משפחת כהן', 'בקשת הלוואה') },
  { id: 'request_blocked_rejected', title: 'בקשה נחסמה — רישום נדחה', recipient: 'פונה', trigger: 'בקשה ממי שרישומו נדחה',
    build: () => requestBlockedRejectedEmail({ family_name: 'כהן', full_name: 'ישראל כהן', marital_status: 'נשואים', reason: 'לא נמצאה זכאות באיגוד הצאצאים' }) },
  { title: 'הגשה במייל נדחתה', recipient: 'פונה', trigger: 'שגיאה בהגשת בקשה במייל',
    build: () => emailIntakeRejectedEmail({ name: 'משפחת כהן', typeLabel: 'בקשת הלוואה', errors: ['חסרה תעודת זהות של הבעל', 'לא צוין סכום ההלוואה המבוקש'], draftHref: 'mailto:igud@chasamsofer.info?subject=hloavaa', action: 'loan', portalUrl: PORTAL, greeting: null }) },
  { title: 'דוח הלוואות שבועי', recipient: 'מנהל גמ״ח', trigger: 'תזמון שבועי',
    build: () => weeklyLoansReportEmail({ pending: 4, awaitingDisbursement: 2, disbursedThisWeek: 3, newLoans: [{ name: 'משפחת כהן', amount: 1500, statusLabel: 'ממתין לביצוע', createdAt: '2026-07-15' }, { name: 'משפחת לוי', amount: 3000, statusLabel: 'אושר', createdAt: '2026-07-17' }] }, PORTAL, '2026-07-13') },
  { title: 'אישור רישום', recipient: 'נרשם', trigger: 'אישור רישום לאיגוד',
    build: () => approvalEmail('ישראל', PORTAL, { family_name: 'כהן', id_number: '123456789', phone: '050-1234567', city: 'בני ברק', marital_status: 'נשואים', spouse_name: 'שרה כהן', children_count: 4 }) },
  { title: 'מענה לצאצא קיים', recipient: 'צאצא קיים', trigger: 'פנייה במייל מנתמך רשום',
    build: () => existingContactEmail({ name: 'ישראל כהן', eligibility_status: 'approved', id_number: '123456789', phone: '050-1234567', city: 'ירושלים', marital_status: 'נשואים', children_count: 4 }, PORTAL) },
  { title: 'הזמנה להרשמה', recipient: 'פונה לא רשום', trigger: 'פנייה במייל שלא נמצאה בכרטסת',
    build: () => registrationInviteEmail(PORTAL) },
  { id: 'docs_pending', title: 'השלמת מסמכים', recipient: 'נתמך', trigger: 'בקשה עם מסמכים חסרים',
    build: () => docsPendingEmail('ישראל כהן', PORTAL, 'נשואים', ['תעודת זהות של הבעל', 'ספח תעודת הזהות של הבעל', 'תעודת זהות של האשה', 'ספח תעודת הזהות של האשה'], 'נא לצרף צילום ברור וקריא של המסמכים.', 'נמצא אי-דיוק: שם הסבא צריך להיות "אברהם" ולא "יצחק".') },
  { title: 'אישור קבלת בקשה', recipient: 'מגיש בקשה', trigger: 'קבלת בקשה חדשה',
    build: () => requestReceivedEmail({ type: 'loan', firstTime: true, beneficiary: { full_name: 'ישראל כהן', family_name: 'כהן', id_number: '123456789', phone: '050-1234567', email: 'cohen@example.com', address: 'רחוב הרב קוק 10', city: 'בני ברק', marital_status: 'נשואים', spouse_name: 'שרה כהן', spouse_id_number: '987654321', children_count: 4 }, requestRows: [['סכום מבוקש', '$1,500'], ['מספר תשלומים', 12], ['מטרת ההלוואה', 'הוצאות חתונה']], documents: [{ name: 'תעודת זהות.pdf', url: 'https://example.com/id.pdf' }, { name: 'אישור הכנסות.pdf' }] }) },
  { title: 'אישור קבלת רישום', recipient: 'נרשם', trigger: 'סיום רישום בפורטל',
    build: () => registrationReceivedEmail({ full_name: 'ישראל כהן', family_name: 'כהן', id_number: '123456789', phone: '050-1234567', email: 'cohen@example.com', address: 'רחוב הרב קוק 10', city: 'בני ברק', marital_status: 'נשואים', spouse_name: 'שרה כהן', spouse_id_number: '987654321', children_count: 4 }, PORTAL, [{ label: 'הגשת בקשת הלוואה', href: 'mailto:igud@chasamsofer.info?subject=hloavaa' }]) },
  { title: 'פנייה לגורם מאשר — סיוע רפואי', recipient: 'גורם מאשר', trigger: 'בקשת סיוע רפואי',
    build: () => financialAidInquiryEmail({ family_name: 'כהן', full_name: 'ישראל כהן', id_number: '123456789', spouse_name: 'שרה כהן', marital_status: 'נשואים', phone: '050-1234567', city: 'בני ברק', children_count: 4 }, 'הוצאות רפואיות גבוהות עקב אשפוז') },
  { title: 'אישור קבלת סיוע רפואי', recipient: 'מבקש', trigger: 'קבלת בקשת סיוע רפואי',
    build: () => financialAidReceivedEmail('משפחת כהן') },
  { title: 'החלטת סיוע רפואי (אושר)', recipient: 'מבקש', trigger: 'החלטה על בקשת סיוע',
    build: () => financialAidDecisionEmail('משפחת כהן', true, 1500) },
  { title: 'אישור הלוואה', recipient: 'לווה', trigger: 'אישור בקשת הלוואה',
    build: () => loanApprovedEmail({ family_name: 'כהן', full_name: 'ישראל כהן', id_number: '123456789', spouse_name: 'שרה כהן', marital_status: 'נשואים', phone: '050-1234567', city: 'בני ברק', children_count: 4 }, { amount: 1500, approved_amount: 1500, installments: 12, monthly_payment: 125, purpose: 'הוצאות חתונה' }) },
  { id: 'birth_approved', title: 'אישור לידה', recipient: 'יולדת', trigger: 'אישור בקשת לידה',
    build: () => birthApprovedEmail({ family_name: 'כהן', full_name: 'ישראל כהן', id_number: '123456789', spouse_name: 'שרה כהן', marital_status: 'נשואים', phone: '050-1234567', city: 'בני ברק', children_count: 4 }, { baby_name: 'משה', baby_gender: 'male', birth_date: '15/07/2026', recovery_home: 'בית החלמה נווה שלום' }, { centers: [{ name: 'מוקד בני ברק', city: 'בני ברק', address: 'רחוב חזון איש 5', pickup_days: 'ראשון-חמישי', pickup_hours: '09:00-14:00' }], serial: '12345', phones: ['050-1234567', '052-7654321'] }) },
  { id: 'birth_rejected', title: 'דחיית בקשת לידה', recipient: 'יולדת', trigger: 'דחיית בקשת לידה',
    build: () => birthRejectedEmail({ family_name: 'כהן', mother_name: 'שרה כהן', reason: 'הבקשה הוגשה לאחר המועד הקבוע בתקנון.' }) },
  { id: 'maternity_card', title: 'כרטיס מזון ליולדת', recipient: 'יולדת', trigger: 'הנפקת כרטיס מזון',
    build: () => maternityCardEmail({ full_name: 'ישראל כהן', family_name: 'כהן', spouse_name: 'שרה כהן' }, { centerName: 'מוקד בני ברק', phones: ['050-1234567', '052-7654321'] }) },
  { id: 'card_stock_replenished', title: 'התחדשות מלאי כרטיסים', recipient: 'יולדת', trigger: 'חידוש מלאי במוקד',
    build: () => cardStockReplenishedEmail('שרה כהן', 'מוקד בני ברק', ['050-1234567', '052-7654321']) },
  { title: 'פרטי כניסה לפורטל', recipient: 'משתמש פורטל', trigger: 'יצירת גישה לפורטל',
    build: () => portalCredentialsEmail({ title: 'פורטל בתי החלמה', intro: 'להלן פרטי הכניסה שלך לפורטל בתי ההחלמה.', portalUrl: `${PORTAL}/recovery`, password: 'AB12CD34', username: 'בית החלמה נווה שלום', usernameLabel: 'שם בית ההחלמה' }) },
  { id: 'recovery_realized', title: 'מימוש זכאות החלמה', recipient: 'מחלקת יולדות', trigger: 'בית החלמה מסמן מימוש',
    build: () => recoveryRealizedEmail({ home: 'בית החלמה נווה שלום', motherName: 'שרה כהן', amount: 1500, nights: 3, receipt: 'REC-2026-0042' }) },
  { id: 'recovery_edit_request', title: 'בקשת תיקון רשומה', recipient: 'מחלקת יולדות', trigger: 'בית החלמה מבקש תיקון',
    build: () => recoveryEditRequestEmail({ home: 'בית החלמה נווה שלום', motherName: 'שרה כהן' }) },
  { id: 'gratitude_request', title: 'בקשת דברי ברכה לנדיב', recipient: 'יולדת', trigger: '10 ימים אחרי אישור לידה',
    build: () => gratitudeRequestEmail({ familyName: 'כהן', motherName: 'שרה כהן', formUrl: `${PORTAL}/gratitude/abc123`, isReminder: false }) },
  { id: 'recovery_feedback', title: 'משוב על בית ההחלמה', recipient: 'יולדת', trigger: 'לאחר שהייה בבית החלמה',
    build: () => recoveryFeedbackEmail({ familyName: 'כהן', motherName: 'שרה כהן', recoveryHome: 'בית החלמה נווה שלום', formUrl: `${PORTAL}/feedback/xyz789`, replyTo: 'feedback+xyz789@chasamsofer.info', questions: [{ position: 1, text: 'שביעות רצון כללית מהשירות', type: 'scale' }, { position: 2, text: 'איכות האוכל', type: 'scale' }, { position: 3, text: 'הערות נוספות', type: 'text' }] }) },
  { title: 'קוד אימות', recipient: 'משתמש', trigger: 'אימות כתובת מייל',
    build: () => verifyCodeEmail('482913') },
  { id: 'gratitude_received', title: 'אישור קבלת דברי ברכה', recipient: 'יולדת', trigger: 'קבלת מכתב ברכה',
    build: () => gratitudeReceivedEmail({ familyName: 'כהן', motherName: 'שרה כהן' }) },

  // ── מסלול היולדת: גרסת הלידה של תבניות משותפות, והמיילים שהנוסח שלהם קבוע בקוד ──
  { id: 'request_received', title: 'אישור קבלת בקשת לידה', recipient: 'יולדת', trigger: 'הגשת בקשת לידה',
    build: () => requestReceivedEmail({ type: 'birth', firstTime: false, beneficiary: { ...SAMPLE_BEN, email: 'cohen@example.com', address: 'רחוב הרב קוק 10', spouse_id_number: '987654321' }, requestRows: [['תאריך הלידה', '15/07/2026'], ['בית החלמה', 'בית החלמה נווה שלום']] }) },
  { id: 'email_intake_rejected', title: 'בקשת לידה במייל לא נקלטה', recipient: 'יולדת', trigger: 'שגיאה בבקשת לידה שנשלחה במייל',
    build: () => emailIntakeRejectedEmail({ name: 'משפחת כהן', typeLabel: 'בקשת לידה', errors: ['חסר צילום תעודת הלידה', 'לא צוין תאריך הלידה'], draftHref: 'mailto:y@chasamsofer.info?subject=birth', action: 'birth', portalUrl: PORTAL, greeting: null }) },
  { id: 'portal_credentials', title: 'פרטי כניסה לפורטל בית החלמה', recipient: 'בית החלמה', trigger: 'שליחת סיסמה לבית החלמה',
    build: () => portalCredentialsEmail({ title: 'פורטל בית ההחלמה — נווה שלום', intro: 'להלן פרטי הכניסה לפורטל בית ההחלמה "נווה שלום". בפורטל ניתן לצפות ברשימת היולדות הזכאיות, לסמן הגעה ולעדכן פרטי שהייה.', portalUrl: `${PORTAL}/portal/maternity/נווה%20שלום`, password: 'AB12CD34', username: 'נווה שלום', usernameLabel: 'בית החלמה' }) },
  { id: 'maternity_inquiry', title: 'הודעה מאגף עזר ליולדות (בירור)', recipient: 'יולדת', trigger: 'הודעה מהמזכירות מתוך התיק',
    build: () => ({ subject: INQUIRY_SUBJECT, html: inquiryFirstEmailHtml(greetByStatus('כהן', 'שרה', 'נשואים'), 'נא לשלוח צילום ברור של תעודת הלידה.\nתודה רבה.', '') }) },
  { id: 'name_fix', title: 'השלמת שם התינוק', recipient: 'יולדת', trigger: 'לחיצה על "שלח בקשת שם"',
    build: () => buildNameFixMail({ aidId: '00000000-0000-0000-0000-000000000000', motherName: 'שרה כהן' }) },
  { id: 'name_fix_reminder', title: 'תזכורת: השלמת שם התינוק', recipient: 'יולדת', trigger: 'תזכורת שבועית',
    build: () => buildNameFixMail({ aidId: '00000000-0000-0000-0000-000000000000', motherName: 'שרה כהן', reminderNumber: 1 }) },
  { id: 'birth_approval_retracted', title: 'ביטול אישור הבקשה', recipient: 'יולדת', trigger: 'פריקת כרטיס של לידה לא מאושרת',
    build: () => birthApprovalRetractedEmail('כהן שרה', { rejected: false }) },
  { id: 'card_pickup_reminder_1', title: 'תזכורת איסוף כרטיס', recipient: 'יולדת', trigger: 'כרטיס שנטען ולא נאסף',
    build: () => cardPickupReminderEmail({ familyName: 'כהן', motherName: 'שרה', isSecond: false, centers: SAMPLE_CENTERS }) },
  { id: 'card_pickup_reminder_2', title: 'תזכורת איסוף נוספת', recipient: 'יולדת', trigger: 'כרטיס שעדיין לא נאסף',
    build: () => cardPickupReminderEmail({ familyName: 'כהן', motherName: 'שרה', isSecond: true, centers: SAMPLE_CENTERS }) },
  { id: 'maternity_vouchers_update', title: 'שוברים מעודכנים', recipient: 'יולדת', trigger: 'שליחת שוברים מתוך התיק',
    build: () => updatedVouchersEmail({ motherName: 'כהן שרה', kinds: ['card', 'recovery'], validity: { card: '26/08/2026', recovery: '19/08/2026' }, days: 5, recoveryHome: 'בית החלמה נווה שלום' }) },
  { id: 'maternity_validity_vouchers', title: 'תאריך התוקף של השוברים', recipient: 'יולדת', trigger: 'שליחה חד-פעמית',
    build: () => validityVouchersEmail({ familyName: 'כהן', motherName: 'שרה', card: true, recovery: true, validity: { card: '26/08/2026', recovery: '19/08/2026' }, one: false }) },
  { id: 'recovery_voucher_update', title: 'עדכון שובר הבראה', recipient: 'יולדת', trigger: 'שינוי ימי הזכאות',
    build: () => recoveryVoucherUpdateEmail({ motherName: 'כהן שרה', days: 6, recoveryHome: 'בית החלמה נווה שלום', recoveryUntil: '19/08/2026' }) },
  { id: 'gratitude_request__reminder', title: 'תזכורת: דברי ברכה', recipient: 'יולדת', trigger: 'יומיים אחרי הבקשה',
    build: () => gratitudeRequestEmail({ familyName: 'כהן', motherName: 'שרה כהן', formUrl: `${PORTAL}/gratitude/abc123`, isReminder: true }) },
  { id: 'gratitude_donor_letter', title: 'מכתב ברכה לנדיב', recipient: 'הנדיב', trigger: 'שליחה מלשונית מכתבי ברכה',
    build: () => ({ subject: DONOR_EMAIL_SUBJECT, html: donorEmailHtml({ id: 'sample', body: null, signature: null, is_anonymous: false, status: 'received', aid: null, letterBen: { family_name: 'כהן', full_name: 'ישראל', spouse_name: 'שרה' } }) }) },
  { id: 'card_low_stock_alert', title: 'מלאי כרטיסי מזון נמוך', recipient: 'צוות', trigger: 'ירידה מתחת לסף',
    build: () => lowStockEmail(4, 5) },
  { id: 'maternity_load_audit_alert', title: 'חריגה בהתאמת טעינות', recipient: 'צוות', trigger: 'בדיקת התאמה מול נדרים',
    build: () => loadAuditEmail([{ name: 'ישראל כהן', clientId: '1234567', unknownTlushim: ['998877'] }]) },
  { id: 'unload_failed_alert', title: 'פריקת הכרטיסים לא רצה', recipient: 'משרד', trigger: 'יומיים בלי פריקה',
    build: () => unloadFailedEmail('2026-12-19', 7) },
]

/** מרנדר את כל דוגמאות המיילים. כשל בודד לא מפיל את הדף — מוצג כרטיס שגיאה. */
export function renderAllEmailSamples(): RenderedEmail[] {
  return SAMPLES.map(s => {
    try {
      return { title: s.title, recipient: s.recipient, trigger: s.trigger, html: s.build().html }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { title: s.title, recipient: s.recipient, trigger: s.trigger, html: `<p style="padding:40px;color:#b91c1c;font-family:sans-serif">שגיאה ברינדור: ${msg}</p>` }
    }
  })
}

/** מזהי הדוגמאות הקיימות (לבדיקה שלכל שורה במסלול היולדת יש דוגמה). */
export const SAMPLE_IDS: string[] = SAMPLES.flatMap(s => (s.id ? [s.id] : []))

/**
 * דוגמה אחת לפי מזהה — לחלון "צפה בדוגמה" בלשונית "מיילים אוטומטיים".
 * null = אין דוגמה למזהה הזה. כשל רינדור מוחזר כהודעת שגיאה ולא נזרק.
 */
export function renderEmailSampleById(id: string): { subject: string | null; html: string } | null {
  const s = SAMPLES.find(x => x.id === id)
  if (!s) return null
  try {
    const built = s.build()
    return { subject: built.subject ?? null, html: built.html }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { subject: null, html: `<p dir="rtl" style="padding:40px;color:#b91c1c;font-family:Heebo,sans-serif">שגיאה ברינדור הדוגמה: ${msg}</p>` }
  }
}
