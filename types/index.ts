export type UserRole = 'admin' | 'secretary' | 'reviewer' | 'collections'

// תווית סיבת אישור לאישורים חריגים — ראו supabase/migrations/20260818_approval_labels.sql
export interface ApprovalLabel {
  id: string
  name: string
  color?: string | null
  notes?: string | null
}

// ⚠️ 'mail' נוסף כמחלקה מלאה ולא נשאר "פתוח לכל איש צוות": עד אז מסלולי
// /api/admin/mail בדקו requireStaff() בלבד, כלומר כל איש צוות פעיל קרא את
// תיבות כל המחלקות — בלי שהיה מפתח כלשהו לסמן אותו במסך ההרשאות.
export type SectionKey = 'beneficiaries' | 'lineage' | 'maternity' | 'maternity_cards' | 'loans' | 'distributions' | 'reports' | 'widows' | 'financial_aid' | 'newsletter' | 'mail' | 'book_fair' | 'kvitel' | 'gilyonot' | 'archive' | 'matchmaker_grants' | 'special_approvals' | 'shas'
export type PermissionLevel = 'none' | 'view' | 'edit' | 'add'
export type UserPermissions = Partial<Record<SectionKey, PermissionLevel>>
export type EligibilityStatus = 'pending' | 'approved' | 'rejected' | 'review' | 'docs_pending' | 'docs_returned' | 'deep_review'
export type Gender = 'male' | 'female'
// ⚠️ awaiting_rabbi_form היא *טיוטה*, לא בקשה שהוגשה: המבקש הוריד את טופס
// אישור הרב וטרם החזיר אותו חתום. היא אינה מגיעה לטיפול המזכיר ואינה
// נספרת כבקשה פתוחה (ראה lib/openLoanGuard.ts).
export type LoanStatus = 'awaiting_rabbi_form' | 'pending' | 'inquiry' | 'approved' | 'active' | 'completed' | 'rejected' | 'defaulted'
export type MaternityStatus = 'pending' | 'active' | 'completed' | 'cancelled' | 'deep_review'
export type CardLoadStatus = 'idle' | 'pending' | 'loaded' | 'failed' | 'unloaded'
export type CardStatus = 'pending' | 'approved' | 'rejected' | 'loaded' | 'awaiting_stock'
export type DistributionStatus = 'planning' | 'active' | 'completed' | 'cancelled'
export type DistributionRecipientStatus = 'pending' | 'received' | 'not_received'
export type NotificationType = 'info' | 'warning' | 'urgent' | 'reminder'
export type WidowRequestType = 'financial' | 'food' | 'general'
export type WidowRequestStatus = 'pending' | 'in_progress' | 'approved' | 'rejected'

export interface Profile {
  id: string
  email: string
  full_name: string
  role: UserRole
  phone?: string
  is_active: boolean
  permissions?: UserPermissions
  mail_label_ids?: string[]
  mail_account?: string
  department?: string | null
  display_title?: string | null
  mail_only?: boolean
  allowed_mailboxes?: string[]
  created_at: string
}

export interface Family {
  id: string
  family_name: string
  notes?: string
  created_at: string
  updated_at: string
  beneficiaries?: Beneficiary[]
}

export interface Beneficiary {
  id: string
  id_number: string
  id_doc_type?: string
  family_name?: string
  full_name: string
  phone?: string
  phone2?: string
  // רשימת המספרים שאומתו (יכולים לקבל קוד כניסה בעתיד)
  verified_phones?: string[]
  email?: string
  // מועד אימות המייל בקוד חד-פעמי. null/undefined = טרם אומת.
  // ⚠️ קיים מאז שאימות המייל ברישום ניתן לכיבוי מההגדרות — עד אז כל מייל
  // רשום היה מאומת בהכרח, ולא היה מה לתעד.
  email_verified_at?: string | null
  address?: string
  city?: string
  birth_date?: string
  gender?: Gender
  family_id?: string
  marital_status?: string
  spouse_name?: string
  spouse_id_number?: string
  spouse_doc_type?: string
  spouse_birth_date?: string
  spouse_phone?: string
  lineage_node_id?: string
  lineage_manual?: string[]
  lineage_chain?: { generation: number; name: string; relation: 'son' | 'son_in_law' | null }[]
  children_count: number
  monthly_support?: number
  past_benefits?: {
    recovery_home?: boolean; food_card?: boolean; holiday_grant?: boolean; catering?: boolean
    // אילו חגים סומנו במענק לקראת החגים (כשholiday_grant=true)
    tishrei_5786?: boolean; pesach_5786?: boolean; shavuot_5786?: boolean
    loan?: boolean; loan_amount?: string; other?: boolean; other_details?: string; notes?: string
    update_topics?: string[]  // נושאים שהמבקש ביקש לקבל עליהם עדכונים שוטפים
  }
  children?: {
    name: string
    id_number: string | null
    gender: string | null
    birth_date: string | null
    doc_type?: string
    marital_status?: string
    // סטטוס לידה — מסומן רק עבור ילדים שנכנסו דרך תיק יולדת.
    // 'pending' = ממתין לאישור לידה · 'approved' = הלידה אושרה
    birth_status?: 'pending' | 'approved'
    maternity_aid_id?: string
  }[]
  eligibility_status: EligibilityStatus
  // בירור סדר הדורות: נשלח קישור לתיקון / המשפחה השיבה. ראו lib/lineageInquiry.
  lineage_link_sent_at?: string | null
  lineage_inquiry_returned_at?: string | null
  // תווית סיבת האישור (אישורים חריגים בלבד — "משפחת שטרן"). רוב הצאצאים
  // בלי תווית, ולכן שני השדות אופציונליים. ה-join מוגדר כמערך אפשרי כי
  // PostgREST מחזיר לעתים אובייקט ולעתים מערך בן-איבר — ראו lib/approvalLabel.
  approval_label_id?: string | null
  approval_label?: ApprovalLabel | ApprovalLabel[] | null
  is_active: boolean
  // ערוץ ההרשמה לאיגוד — portal/nedarim/phone/email/admin. ראו lib/distributionSources.
  registration_source?: string | null
  notes?: string
  signature?: string | null
  rejection_reason?: string
  /** סיבת המערכת (בדיקה מעמיקה / דחייה אוטומטית — lib/familyLineageEdit isAutoRejection). */
  deep_review_reason?: string | null
  docs_notes?: string
  required_docs?: string
  // מעגל תיקונים — בקשת תיקון עץ דורות + מעקב שליחה/החזרה
  lineage_fix_required?: boolean
  lineage_fix_note?: string | null
  lineage_fixed_at?: string | null
  lineage_chain_before_fix?: { generation: number; name: string; relation: 'son' | 'son_in_law' | null }[] | null
  docs_sent_at?: string | null
  docs_returned_at?: string | null
  nedarim_id?: string
  created_at: string
  updated_at: string
  family?: Family
}

export interface FamilyRelation {
  id: string
  person_id: string
  related_person_id: string
  relation_type: string
  document_verified: boolean
  verified_by?: string
  notes?: string
  created_at: string
  person?: Beneficiary
  related_person?: Beneficiary
}

export interface Document {
  id: string
  beneficiary_id: string
  doc_type: string
  file_url?: string
  file_name?: string
  verified: boolean
  verified_by?: string
  uploaded_at: string
}

export interface MaternityAid {
  id: string
  beneficiary_id: string
  birth_date: string
  baby_name?: string
  baby_id_type?: 'id' | 'passport'
  baby_id_number?: string
  baby_gender?: 'male' | 'female'
  // לידת תאומים — שני תינוקות בלידה אחת. babies מחזיק את כל התינוקות
  // (תינוק אחד בלידה רגילה, שניים בתאומים). baby_* = התינוק הראשון (תאימות לאחור).
  is_twins?: boolean
  babies?: { name?: string | null; gender?: 'male' | 'female' | null; id_type?: 'id' | 'passport'; id_number?: string | null }[]
  birth_certificate_url?: string
  // אישור לידה של התינוק השני — רק בתאומים, שני מסמכים נפרדים ולא אחד משותף.
  birth_certificate_url_2?: string
  // תאריך סיום הזכאות האפקטיבי (ברירת מחדל: לידה + 6 שבועות; ניתן להארכה ידנית)
  six_weeks_end?: string
  approved_at?: string | null
  // הארכת זכאות ידנית — חורגת מ-6 השבועות במקרים חריגים
  eligibility_extended?: boolean
  eligibility_extended_at?: string
  eligibility_extension_reason?: string
  card_number?: string
  // מוגדר רק כששיוך הכרטיס בנדרים הושלם בפועל (דרך שיחת המרכזיה) — משמש כאינדיקציה "שויך כרטיס"
  card_picked_up_at?: string
  card_balance: number
  card_loaded_at?: string
  card_expires_at?: string
  card_load_status?: CardLoadStatus
  card_load_amount?: number
  card_tlush_id?: string
  card_load_error?: string
  card_unloaded_at?: string
  weekly_amount: number
  total_weeks: number
  recovery_home?: string
  // בית החלמה חריג (אישור מנהל, תשלום לפי קבלה) — ראו מיגרציה 20261017
  recovery_exception?: boolean
  recovery_exception_note?: string | null
  recovery_exception_receipt_path?: string | null
  recovery_exception_receipt_name?: string | null
  recovery_exception_by?: string | null
  recovery_exception_at?: string | null
  recovery_from?: string
  recovery_to?: string
  // בחירת ההטבות של היולדת — כרטיס מזון ו/או בית החלמה. ברירת מחדל true
  // (בקשות ישנות = שתיהן). משפיע על השוברים הנשלחים באישור.
  wants_food_card?: boolean
  wants_recovery?: boolean
  recovery_arrived?: boolean | null
  recovery_arrived_at?: string
  recovery_arrived_by?: string
  recovery_amount?: number
  recovery_amount_status?: string
  recovery_amount_at?: string
  recovery_nights?: number
  recovery_stay_from?: string | null
  recovery_stay_to?: string | null
  recovery_receipt_number?: string
  recovery_receipt_url?: string
  recovery_locked?: boolean
  recovery_edit_requested_at?: string
  // ימי הזכאות של היולדת בבית ההחלמה שאושרו (ברירת מחדל: רגילה=2 · תאומים=4; ניתן לעריכה ידנית)
  recovery_eligibility_days?: number
  status: MaternityStatus
  // 'live' = לידה רגילה (ברירת מחדל) · 'silent' = לידה שקטה
  birth_type?: 'live' | 'silent'
  card_status?: CardStatus
  card_center_id?: string
  approved_by?: string
  notes?: string
  // סיבת דחייה — מוזנת בעת דחיית הבקשה (סטטוס 'cancelled') ונשלחת ליולדת במייל
  rejection_reason?: string | null
  created_at: string
  updated_at: string
  beneficiary?: Beneficiary
}

// מוקד חלוקת כרטיסי מזון. remaining/approved/loaded מחושבים בצד שרת.
export interface CardCenter {
  id: string
  name: string
  stock: number
  is_active: boolean
  notes?: string
  city?: string
  address?: string
  pickup_days?: string | null
  pickup_hours?: string | null
  created_at: string
  updated_at: string
  approved?: number   // אושרו וטרם נטענו
  loaded?: number     // נטענו (נוכו מהמלאי)
  remaining?: number  // נשאר פיזית = stock - loaded
  available?: number  // פנוי לאישור = stock - approved - loaded
  waiting?: number    // משפחות שממתינות לקבל כרטיס במוקד זה (אין מלאי)
}

export interface Loan {
  id: string
  beneficiary_id: string
  amount: number
  approved_amount?: number | null
  installments: number
  monthly_payment: number
  purpose?: string
  purpose_details?: string
  declaration?: string
  /** ⚠️ added_in_inquiry — המסמך לא הגיע עם הבקשה אלא הושלם במהלך הבירור. */
  document_urls?: { url: string; name: string; added_in_inquiry?: boolean }[]
  status: LoanStatus
  approved_by?: string
  start_date?: string
  end_date?: string
  /**
   * ⚠️ שני שלבים נפרדים, ולא אחד: note_sent_at = השטר נשלח לחתימה,
   * disbursed_at = ההפקדה בוצעה בפועל. שניהם נקבעים בפורטל הביצוע,
   * בשני כפתורים שונים, והפער ביניהם הוא עבודה שממתינה.
   */
  note_sent_at?: string | null
  note_sent_by?: string | null
  disbursed_at?: string | null
  disbursed_by?: string | null
  /** הערה שנכתבה בפורטל הביצוע (/shared/loans) + מצב ההתראה למזכירות. */
  portal_note?: string | null
  portal_note_at?: string | null
  /** 'open' = ממתינה לטיפול · 'handled' = טופלה · null = אין הערה */
  portal_note_alert?: string | null
  /** "לטיפול בהמשך" — ההתראה שקטה עד המועד הזה. */
  portal_note_remind_at?: string | null
  portal_note_handled_at?: string | null
  /** תשובת המשרד להערה. גלויה לגורם המבצע בפורטל. */
  portal_reply?: string | null
  portal_reply_at?: string | null
  /** טופס אישור הרב החתום, כפי שצורף בהגשה. */
  rabbi_form_url?: string | null
  /** מועד ההכרעה. null בבקשות שהוכרעו לפני הוספת התיעוד. */
  approved_at?: string | null
  rejected_at?: string | null
  rejected_by?: string | null
  /** סיבת דחיית *הבקשה הזו* — נבדלת מ-rejection_reason של המשפחה. */
  rejection_reason?: string | null
  /**
   * מאיפה הוגשה הבקשה — 'portal' (האתר) או 'email'.
   * ⚠️ null בבקשות שקדמו לשדה: אינן יודעות מאיפה הגיעו, וקביעת ערך
   * עבורן הייתה ממציאה נתון. ראו lib/loanSubmissionSource.
   */
  submission_source?: string | null
  /** הערות *המבקש* — ממולא בטופס ההגשה ומוצג בכרטסת כדברי הפונה. */
  notes?: string
  /**
   * הערות *המשרד* — שדה פנימי לצוות, נערך בכרטסת לפני ההכרעה.
   * ⚠️ אינו נחשף למבקש ואינו נשלח במיילים. נפרד מ-notes בכוונה.
   */
  office_notes?: string | null
  created_at: string
  updated_at: string
  beneficiary?: Beneficiary
}

export interface LoanPayment {
  id: string
  loan_id: string
  amount: number
  paid_at: string
  payment_method?: string
  is_late: boolean
  recorded_by?: string
  notes?: string
}

export interface Distribution {
  id: string
  name: string
  holiday?: string
  description?: string
  criteria?: Record<string, unknown>
  total_budget?: number
  status: DistributionStatus
  distribution_date?: string
  // ── חלוקות חגים (שלב הרישום) ──
  /** שנה חופשית — "תשפ״ו" / "2026" */
  year?: string
  /** הסכום המתוכנן לכל משפחה; ממנו נגזר הצפי הכולל */
  amount_per_family?: number
  /** הרישום פתוח? רק חלוקה פעילה מקבלת רישומים */
  registration_open?: boolean
  /** מתג פעילה / מושבתת. false = החלוקה לא עובדת בשום ערוץ (חסר = פעילה) */
  enabled?: boolean | null
  registration_opened_at?: string
  registration_closed_at?: string
  created_by?: string
  created_at: string
  updated_at: string
  recipients?: DistributionRecipient[]
}

export type DistributionSource = 'portal' | 'phone' | 'email' | 'admin'

export interface DistributionRecipient {
  id: string
  distribution_id: string
  family_id?: string
  beneficiary_id?: string
  amount?: number
  item_description?: string
  received_at?: string
  /** מאיפה הגיע הרישום — לפילוח ערוצים */
  source?: DistributionSource
  registered_at?: string
  phone?: string
  notified_at?: string
  notify_error?: string
  status: DistributionRecipientStatus
  family?: Family
  beneficiary?: Beneficiary
}

export interface ActivityLog {
  id: string
  user_id?: string
  action: string
  entity_type?: string
  entity_id?: string
  details?: Record<string, unknown>
  created_at: string
  user?: Profile
}

export interface Notification {
  id: string
  user_id?: string
  title: string
  message?: string
  type: NotificationType
  is_read: boolean
  created_at: string
}

export interface DashboardStats {
  total_beneficiaries: number
  pending_approvals: number
  active_loans: number
  maternity_active: number
  distributions_planned: number
  total_loan_amount: number
}

export interface WidowRequest {
  id: string
  beneficiary_id: string
  request_type: WidowRequestType
  description?: string
  amount?: number
  status: WidowRequestStatus
  // בקשה שמקורה בתור הסיוע: הטיפול בה שם
  aidHref?: string
  aidType?: 'widow' | 'orphans'
  notes?: string
  reviewed_by?: string
  reviewed_at?: string
  created_at: string
  updated_at: string
  beneficiary?: Beneficiary
}

export const WIDOW_REQUEST_TYPE_LABELS: Record<WidowRequestType, string> = {
  financial: 'קרן סיוע כספי',
  food: 'סיוע במזון / שוברים',
  general: 'בקשת עזרה כללית',
}

export const WIDOW_REQUEST_STATUS_LABELS: Record<WidowRequestStatus, string> = {
  pending: 'ממתין לטיפול',
  in_progress: 'בטיפול',
  approved: 'אושר',
  rejected: 'נדחה',
}

export const WIDOW_REQUEST_STATUS_COLORS: Record<WidowRequestStatus, string> = {
  pending: 'bg-amber-100 text-amber-700',
  in_progress: 'bg-blue-100 text-blue-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
}

// ─── תמיכות אלמנות (לוג תשלומים לתיק משפחה) ───
export type WidowSupportType = 'one_time' | 'monthly' | 'holiday' | 'medical' | 'food' | 'other'

export interface WidowSupportPayment {
  id: string
  beneficiary_id: string
  amount: number
  paid_at: string
  type: WidowSupportType
  note?: string
  created_at: string
}

export const WIDOW_SUPPORT_TYPE_LABELS: Record<WidowSupportType, string> = {
  one_time: 'חד-פעמי',
  monthly: 'קצבה חודשית',
  holiday: 'חג',
  medical: 'רפואי',
  food: 'מזון',
  other: 'אחר',
}

// ─── סיוע כספי ───
export type FinancialAidStatus = 'pending' | 'deep_review' | 'inquiry' | 'awaiting_decision' | 'approved' | 'rejected'

export interface FinancialAidRequest {
  id: string
  beneficiary_id?: string | null
  source?: 'admin' | 'public'
  is_descendant?: boolean
  aid_type?: 'medical' | 'widow' | 'orphans' | 'econ' | 'other' | null
  request_no?: number | null
  family?: unknown
  income?: unknown
  decision_note?: string | null
  reminder_sent_at?: string | null
  unread?: number
  relation?: string | null
  referrer?: string | null
  applicant_name?: string | null
  applicant_id_number?: string | null
  claimed_descendant?: boolean | null
  match_found?: boolean | null
  match_method?: 'session' | 'entered_id' | null
  deceased_date?: string | null
  submitter?: { name?: string; relation?: string; phone?: string; email?: string } | null
  submitter_id_number?: string | null
  missing_docs?: string[] | null
  duplicate_of?: string[] | null
  applicant_phone?: string | null
  applicant_email?: string | null
  applicant_address?: string | null
  applicant_city?: string | null
  requested_amount?: number | null
  final_message_sent_at?: string | null
  reason?: string
  document_url?: string
  document_name?: string
  status: FinancialAidStatus
  amount?: number
  /** מטבע הסכום המאושר (13.12.2026) */
  amount_currency?: 'ILS' | 'USD' | null
  decision_email?: string
  gmail_thread_id?: string
  gmail_message_id?: string
  sent_to_decision_at?: string
  decision_reply?: string
  decision_replied_at?: string
  reviewed_by?: string
  notes?: string
  created_at: string
  updated_at: string
  beneficiary?: Beneficiary
}

export const FINANCIAL_AID_STATUS_LABELS: Record<FinancialAidStatus, string> = {
  pending: 'ממתין לטיפול',
  deep_review: 'בדיקה מעמיקה',
  inquiry: 'בבירור',
  awaiting_decision: 'נשלח לגורם מאשר',
  approved: 'מאושר',
  rejected: 'נדחה',
}

export const FINANCIAL_AID_STATUS_COLORS: Record<FinancialAidStatus, string> = {
  pending: 'bg-amber-100 text-amber-700',
  deep_review: 'bg-violet-100 text-violet-700',
  inquiry: 'bg-sky-100 text-sky-700',
  awaiting_decision: 'bg-blue-100 text-blue-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'מנהל',
  secretary: 'מזכירות',
  reviewer: 'בודק',
  collections: 'גבייה',
}

export const ELIGIBILITY_LABELS: Record<EligibilityStatus, string> = {
  pending: 'ממתין לאישור ראשוני',
  approved: 'מאושר',
  rejected: 'נדחה',
  review: 'ממתין לאישור מסמכים',
  docs_pending: 'השלמת מסמכים',
  docs_returned: 'הוחזר תיקון — לבדיקה',
  deep_review: 'בדיקה מעמיקה — סטייה ביחוס',
}

export const LOAN_STATUS_LABELS: Record<LoanStatus, string> = {
  awaiting_rabbi_form: 'ממתין לטופס אישור רב',
  pending: 'ממתין',
  inquiry: 'בתהליך בירור',
  approved: 'מאושר',
  active: 'פעיל',
  completed: 'הושלם',
  rejected: 'נדחה',
  defaulted: 'בפיגור',
}

export const MATERNITY_STATUS_LABELS: Record<MaternityStatus, string> = {
  pending: 'ממתין',
  active: 'פעיל',
  completed: 'הושלם',
  cancelled: 'בוטל',
  deep_review: 'בדיקה מעמיקה',
}

export const CARD_LOAD_STATUS_LABELS: Record<CardLoadStatus, string> = {
  idle: 'לא הוטען',
  pending: 'בתהליך…',
  loaded: 'הוטען',
  failed: 'נכשל',
  unloaded: 'נפרק',
}

export const DISTRIBUTION_STATUS_LABELS: Record<DistributionStatus, string> = {
  planning: 'בתכנון',
  active: 'פעיל',
  completed: 'הושלם',
  cancelled: 'בוטל',
}

export const GENDER_LABELS: Record<Gender, string> = {
  male: 'זכר',
  female: 'נקבה',
}

export const RELATION_TYPES = [
  'אב',
  'אם',
  'בן',
  'בת',
  'אח',
  'אחות',
  'דוד',
  'דודה',
  'בן דוד',
  'בת דוד',
  'סבא',
  'סבתא',
  'נכד',
  'נכדה',
  'גיסה',
  'גיס',
  'חם',
  'חמות',
  'חתן',
  'כלה',
]

export const MARITAL_STATUS_OPTIONS = [
  'רווק/ה',
  'נשוי/אה',
  'גרוש/ה',
  'אלמן/ה',
]

export const HOLIDAY_OPTIONS = [
  'ראש השנה',
  'סוכות',
  'חנוכה',
  'פורים',
  'פסח',
  'שבועות',
  'ט"ו בשבט',
  'חג המולד',
  'אחר',
]

export const CITY_OPTIONS = [
  'ירושלים',
  'תל אביב',
  'חיפה',
  'ראשון לציון',
  'פתח תקווה',
  'אשדוד',
  'נתניה',
  'בני ברק',
  'חולון',
  'באר שבע',
  'אחר',
]
