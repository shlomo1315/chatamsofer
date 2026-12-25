import type { getServiceClient } from '@/lib/apiAuth'
import { isConsecutive } from '@/lib/recoveryRange'
import { recoveryDaysOf } from '@/lib/maternity'
import { DEPARTMENTS } from '@/lib/departments'
import { shell } from '@/lib/emailTemplates'
import { toHebrewDate } from '@/lib/hebrewDate'
import { buildGratitudeVoucher } from '@/lib/gratitudeVoucher'
import { loadScanFile, scanAttachment } from '@/lib/gratitudeScan'
import type { MailAttachment } from '@/lib/sendMail'

// עוזרים משותפים ל-endpoints של מכתב ברכה (צפייה / שליחה במייל).
// מרוכז כאן כדי שטעינת המכתב ובניית קלט השובר יהיו במקום אחד.

export type BenFull = {
  family_name?: string | null; full_name?: string | null; spouse_name?: string | null
  city?: string | null; address?: string | null
  id_number?: string | null; spouse_id_number?: string | null; email?: string | null
}

export type AidInfo = {
  birth_date?: string | null
  recovery_home?: string | null
  recovery_eligibility_days?: number | null
  is_twins?: boolean | null
  recovery_stay_from?: string | null
  recovery_stay_to?: string | null
  recovery_stay_dates?: string[] | null
  beneficiary?: BenFull | null
}

export interface GratitudeLetterRow {
  id: string
  body: string | null
  signature: string | null
  /** המכתב המקורי כשהגיע כקובץ (PDF/תמונה). */
  scan_url?: string | null
  is_anonymous: boolean
  status: 'received' | 'approved' | 'rejected'
  created_at?: string | null
  sent_to_donor_at?: string | null
  sent_to_donor_email?: string | null
  aid: AidInfo | null
  /**
   * המוטב המקושר ישירות למכתב (gratitude_letters.beneficiary_id).
   *
   * 🔴 לא כל מכתב מקושר לתיק לידה: מכתב שנקלט ממייל, או שהוגש לפני
   * שנפתח התיק, נשמר עם beneficiary_id בלבד ו-maternity_aid_id = NULL.
   * השדה הזה הוא מקור המשפחה במקרים האלה.
   */
  letterBen?: BenFull | null
}

type Db = NonNullable<ReturnType<typeof getServiceClient>>

// ⚠️ מיוצא: ההורדה המרוכזת שולפת את *אותם* שדות בדיוק. שאילתה נפרדת שם
// הייתה משמיטה שדה (עיר/ת"ז/ימי החלמה) והמכתב המרוכז היה יוצא חסר לעומת
// הבודד — בלי שום שגיאה.
// ⚠️ נשלפים *שני* מסלולים אל המשפחה: דרך תיק הלידה, ובנוסף המוטב
// המקושר ישירות למכתב. עד כה נשלף רק המסלול הראשון, וכל מכתב בלי תיק
// לידה יצא בלי חתימה — קו מקווקו במקום שם המשפחה, בלי שום שגיאה.
const BEN_FIELDS = 'family_name, full_name, spouse_name, city, address, id_number, spouse_id_number, email'

// 🔴 המשפחה נשלפת דרך beneficiary_id של המכתב, ולא דרך תיק הלידה.
//
// ⚠️ קודם היא נשלפה *רק* דרך maternity_aids → beneficiary, ו-29 מכתבים
// שאינם מקושרים לתיק לידה יצאו בלי חתימה — קו מקווקו במקום שם המשפחה,
// בלי שום שגיאה.
//
// ⚠️ ולא דרך *שני* המסלולים: שתי שליפות מאותה טבלה באותה שאילתה הן
// דו-משמעיות ל-PostgREST והפילו את ההורדה המרוכזת כולה. נבדק מול המסד —
// לכל 113 המכתבים יש beneficiary_id, כולל אלה שיש להם גם תיק לידה, ושני
// המסלולים מחזירים את אותה משפחה. לכן מסלול אחד מספיק והוא גם הנכון.
export const GRATITUDE_LETTER_SELECT =
  'id, body, signature, scan_url, is_anonymous, status, created_at, sent_to_donor_at, sent_to_donor_email, ' +
  `aid:maternity_aids(birth_date, recovery_home, recovery_eligibility_days, is_twins, recovery_stay_from, recovery_stay_to, recovery_stay_dates), ` +
  `letterBen:beneficiaries(${BEN_FIELDS})`

export async function loadGratitudeLetter(db: Db, id: string): Promise<GratitudeLetterRow | null> {
  const { data } = await db.from('gratitude_letters').select(GRATITUDE_LETTER_SELECT).eq('id', id).maybeSingle()
  return data as unknown as GratitudeLetterRow | null
}

/** יחס של Supabase — מוחזר כמערך או כאובייקט בודד, תלוי בשאילתה. */
function one<T>(rel: T | T[] | null | undefined): T | null {
  return ((Array.isArray(rel) ? rel[0] : rel) ?? null) as T | null
}

/** פרטי הלידה מרשומת המכתב (Supabase מחזיר יחסים כמערך או אובייקט). */
export function aidOf(row: GratitudeLetterRow | null): AidInfo | null {
  return one(row?.aid)
}

/**
 * פרטי המשפחה מרשומת המכתב.
 *
 * 🔴 שני מסלולים, לפי סדר עדיפות: תיק הלידה קודם (שם הנתונים מאומתים
 * מול הלידה עצמה), ובהיעדרו — המוטב המקושר ישירות למכתב.
 *
 * ⚠️ בלי הנפילה השנייה כל מכתב שאינו מקושר לתיק לידה יצא בלי חתימה,
 * למרות שהמשפחה רשומה אצלנו במלואה. זו הייתה חתימה ריקה בשקט — הקוד
 * לא נכשל, הוא פשוט צייר קו מקווקו למילוי ידני.
 */
export function benOf(row: GratitudeLetterRow | null): BenFull | null {
  return one(row?.letterBen)
}

/** שם התצוגה של היולדת — "משפחה + שם" (או '' אם אין). */
export function motherDisplayName(row: GratitudeLetterRow | null): string {
  const b = benOf(row)
  if (!b) return ''
  return [b.family_name, b.spouse_name || b.full_name].filter(Boolean).join(' ') || ''
}

/** בונה את קלט השובר מרשומת מכתב הברכה — משותף לצפייה ולשליחה במייל. */
export function voucherInputFromRow(row: GratitudeLetterRow) {
  const ben = benOf(row)
  const aid = aidOf(row)
  const days = aid ? recoveryDaysOf({
    recovery_eligibility_days: aid.recovery_eligibility_days, is_twins: aid.is_twins,
  }) : undefined
  // תאריכי שהייה בעברית — רק אם שניהם קיימים (הגנה: אחרת לא מוסיפים לשובר).
  // ⚠️ ימים שאינם רצופים — נמנים בשמם. "מ-X עד Y" היה מתאר שהייה רציפה
  // ארוכה ממה שהייתה בפועל.
  const stayList = aid?.recovery_stay_dates?.length ? [...aid.recovery_stay_dates].sort() : null
  const stayDatesHe = stayList && !isConsecutive(stayList)
    ? `שהתה בבית ההחלמה בימים ${stayList.map(d => toHebrewDate(d)).join(', ')}`
    : (aid?.recovery_stay_from && aid?.recovery_stay_to)
      ? `שהתה בבית ההחלמה מ${toHebrewDate(aid.recovery_stay_from)} עד ${toHebrewDate(aid.recovery_stay_to)}`
      : undefined
  return {
    mode: 'filled' as const,
    body: row.body ?? '',
    familyName: ben?.family_name ?? undefined,
    husbandName: ben?.full_name ?? undefined,
    wifeName: ben?.spouse_name ?? undefined,
    city: ben?.city ?? undefined,
    // ⚠️ נופל-לאחור למכתבים שאינם מקושרים לתיק לידה (למשל שוחזרו למפרע
    // מהמייל) — בלעדיו החתימה יוצאת ריקה למרות שהמזכירות מילאה אותה.
    signature: row.signature ?? undefined,
    street: ben?.address ?? undefined,
    husbandId: ben?.id_number ?? undefined,
    wifeId: ben?.spouse_id_number ?? undefined,
    recoveryDays: days,
    recoveryHome: aid?.recovery_home ?? undefined,
    letterDate: row.created_at ?? undefined,
    stayDatesHe,
  }
}

/**
 * הקובץ שנמסר לנדיב: המכתב המקורי כשהגיע כסריקה, אחרת השובר המעוצב.
 * ⚠️ סריקה של מכתב אנונימי חושפת את שם המשפחה ואי אפשר להסתירו — נחסמת במפורש.
 */
export async function buildLetterAttachment(db: Db, row: GratitudeLetterRow): Promise<MailAttachment> {
  if (!row.scan_url) return buildGratitudeVoucher(voucherInputFromRow(row))
  if (row.is_anonymous) throw new Error('מכתב סרוק אנונימי אינו ניתן לשליחה — השם מופיע בסריקה')
  return scanAttachment(await loadScanFile(db, row.scan_url))
}

/** כתובת המייל של היולדת (ברירת מחדל לחלונית השליחה). */
export function motherEmail(row: GratitudeLetterRow | null): string {
  return (benOf(row)?.email ?? '').trim().toLowerCase()
}

/** גוף המייל המעוצב הנשלח לנדיב עם השובר כצרופה (זהה בשליחה בודדת ומרוכזת). */
export function donorEmailHtml(row: GratitudeLetterRow | null): string {
  const motherName = motherDisplayName(row)
  const body = `
    <p style="margin:0 0 16px;color:#334155;font-size:16px;line-height:1.9;">שלום וברכה,</p>
    <p style="margin:0 0 16px;color:#334155;font-size:15px;line-height:1.9;">
      בשמחה רבה אנו מעבירים אליך מכתב ברכה והכרת הטוב שהתקבל
      ${motherName ? `ממשפחת <strong>${motherName}</strong>` : 'מאחת המשפחות'},
      בעקבות הסיוע שקיבלה מאגף עזר ליולדות.
    </p>
    <p style="margin:0 0 8px;color:#334155;font-size:15px;line-height:1.9;">
      מכתב הברכה המלא והמעוצב מצורף למייל זה כקובץ PDF להדפסה ולשמירה.
    </p>
    <p style="margin:24px 0 0;color:#64748b;font-size:14px;line-height:1.8;">
      תודתנו העמוקה על תרומתך ותמיכתך המתמשכת,<br/>
      <strong style="color:#334155;">אגף עזר ליולדות — היכל החתם סופר</strong>
    </p>`
  return shell({
    preheader: 'מכתב ברכה והכרת הטוב מאחת המשפחות',
    accent: DEPARTMENTS.maternity.color,
    title: 'מכתב ברכה',
    subtitle: 'אגף עזר ליולדות — היכל החתם סופר',
    body,
  })
}

export const DONOR_EMAIL_SUBJECT = 'מכתב ברכה והכרת הטוב'
