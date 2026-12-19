// ─────────────────────────────────────────────────────────────────────────────
// חלוקות חגים — שיוך הכרטיס למשפחה מאושרת.
//
// ⚠️ מצב נוכחי: מצב האישור (approval_status) פעיל ומנוהל במסך החלוקה. *ערוץ*
// שיוך הכרטיס הוא שלב ב' ואינו מחובר עדיין לשלוחה הטלפונית — השלוחה עושה כרגע
// רישום ראשוני בלבד. הקוד כאן מוכן ומכוסה בבדיקות, וממתין לערוץ שיצרוך אותו.
//
// הזרימה בפועל: המשפחה נרשמת (שלב א'), הצוות מאשר, המשפחה מקבלת כרטיס פיזי
// במוקד ומשייכת אותו בעצמה — בטלפון או בממשק. השיוך הוא מה שהופך את הכרטיס
// לפעיל אצל נדרים, ולכן הוא נכתב אצלנו *רק* אחרי שנדרים אישר.
//
// ⚠️ הזכאות לשייך כרטיס נקבעת כאן ולא בכל ערוץ בנפרד. השלוחה הטלפונית, הממשק
// והמוקד כולם קוראים את eligibility(), כי שלוש בדיקות נפרדות ל"האם המשפחה
// מאושרת" היו נפרדות זו מזו בעדכון הראשון, ואז ערוץ אחד מאפשר מה שאחר חוסם.
//
// ⚠️ אנחנו לא סומכים על "ok" של נדרים בלבד: נדרים לעיתים מקשר את הכרטיס ומחזיר
// שגיאה או פסק-זמן. לכן כשל מאומת מול נדרים בשליפה חוזרת לפני שהוא מדווח כשל,
// אחרת המשפחה מקבלת "נכשל" על כרטיס שכן שויך והצוות מחפש תקלה שאינה קיימת.
// ─────────────────────────────────────────────────────────────────────────────
import { getServiceClient } from '@/lib/apiAuth'
import { getOpenDistribution, type ActiveDistribution } from '@/lib/holidayDistributions'
import {
  getHolidayNedarimCreds, setMagneticCard, getClientCardFull, findClientByZeout, saveClientCard,
} from '@/lib/nedarim'
import { pickIdForCreate, isAlreadyRegistered } from '@/lib/holidayClientCreate'
import { isRetiredHolidayCard, RETIRED_CARD_ERROR } from '@/lib/holidayRetiredCards'

export const HOLIDAY_CARD_DIGITS = 16

/** שדות המשפחה הדרושים לאיתור *ולהקמה* בנדרים. */
interface BenRow {
  id: string
  id_number?: string | null
  id_doc_type?: string | null
  spouse_id_number?: string | null
  spouse_doc_type?: string | null
  family_name?: string | null
  full_name?: string | null
  phone?: string | null
  phone2?: string | null
  email?: string | null
  address?: string | null
  city?: string | null
  /**
   * 🔴 מזהה המשפחה במוסד *החגים* בנדרים (7014553).
   *
   * ⚠️ נפרד מ-nedarim_id, ששייכת למוסד היולדות (7018265). מזהה לקוח שנוצר
   * במוסד אחד חסר משמעות בשני, ושימוש בו שם פונה על משפחה אחרת לגמרי —
   * כלומר כסף שיוצא ללא הנמען הנכון. 66 משפחות מחזיקות כרטיסים משני
   * המוסדות, ואצלן הבלבול הזה היה ודאי.
   */
  nedarim_id_holiday?: string | null
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected'

export interface HolidayRecipient {
  id: string
  distribution_id: string
  beneficiary_id: string | null
  approval_status: ApprovalStatus
  card_number: string | null
  card_linked_at: string | null
  card_link_error: string | null
}

const RECIPIENT_COLS =
  'id, distribution_id, beneficiary_id, approval_status, card_number, card_linked_at, card_link_error'

/** שורת הנרשם של המשפחה בחלוקה מסוימת — null כשלא נרשמה. */
export async function getRecipient(
  distributionId: string,
  beneficiaryId: string,
): Promise<HolidayRecipient | null> {
  const db = getServiceClient()
  if (!db) return null
  const { data } = await db
    .from('distribution_recipients')
    .select(RECIPIENT_COLS)
    .eq('distribution_id', distributionId)
    .eq('beneficiary_id', beneficiaryId)
    .maybeSingle()
  return (data as HolidayRecipient | null) ?? null
}

export type DenyReason = 'closed' | 'not_registered' | 'not_approved' | 'rejected' | 'already_linked'

export type CardEligibility =
  | { allowed: true; recipient: HolidayRecipient; distribution: ActiveDistribution }
  | { allowed: false; reason: DenyReason; recipient?: HolidayRecipient; distribution?: ActiveDistribution }

/**
 * ההחלטה עצמה — פונקציה טהורה, כדי שתהיה ניתנת לבדיקה בלי מסד.
 *
 * ⚠️ 'already_linked' אינו כשל אלא מצב תקין: מי ששייך כבר צריך לשמוע זאת ולא
 * הודעת שגיאה, ובעיקר לא לשייך כרטיס שני שיפצל את היתרה.
 *
 * ⚠️ 'default deny': כל מצב אישור שאינו בדיוק 'approved' נחסם. אם ייווסף בעתיד
 * מצב חדש (למשל 'on_hold'), הוא ייחסם מעצמו ולא ייפתח בשקט לשיוך כרטיס.
 */
export function decideCardEligibility(
  dist: ActiveDistribution | null,
  rec: HolidayRecipient | null,
): CardEligibility {
  if (!dist) return { allowed: false, reason: 'closed' }
  if (!rec) return { allowed: false, reason: 'not_registered', distribution: dist }
  if (rec.approval_status === 'rejected') return { allowed: false, reason: 'rejected', recipient: rec, distribution: dist }
  if (rec.approval_status !== 'approved') return { allowed: false, reason: 'not_approved', recipient: rec, distribution: dist }
  if (rec.card_number && rec.card_linked_at) {
    return { allowed: false, reason: 'already_linked', recipient: rec, distribution: dist }
  }
  return { allowed: true, recipient: rec, distribution: dist }
}

/** האם המשפחה יכולה לשייך כרטיס לחלוקה הפתוחה — התשובה היחידה במערכת. */
export async function cardEligibility(beneficiaryId: string): Promise<CardEligibility> {
  const dist = await getOpenDistribution()
  if (!dist) return { allowed: false, reason: 'closed' }
  return decideCardEligibility(dist, await getRecipient(dist.id, beneficiaryId))
}

export interface LinkCardResult {
  ok: boolean
  /** שויך עכשיו (false = היה משויך כבר, וזו הצלחה) */
  linked: boolean
  /** נוסח השגיאה של נדרים — מוקרא למתקשר כמו שהוא, כי הוא הסיבה האמיתית */
  error?: string
}

/**
 * שיוך כרטיס בנדרים + שמירה על שורת הנרשם.
 *
 * ⚠️ הכתיבה אצלנו מותנית בהצלחה בנדרים: כרטיס שנשמר אצלנו ולא שויך בנדרים היה
 * מוצג לצוות כמשויך, והמשפחה הייתה מגיעה לחנות עם כרטיס מת.
 */
export async function linkHolidayCard(
  beneficiaryId: string,
  cardNumber: string,
  opts: {
    phone?: string | null
    /**
     * 🔴 מזהה החלוקה שהקורא כבר זיהה — עוקף את getOpenDistribution.
     *
     * ⚠️ getOpenDistribution מחזירה חלוקה רק כש-registration_open=true,
     * כלומר שער *הרישום*. שיוך הכרטיס קורה בשלב האיסוף, הרבה אחרי
     * שהרישום נסגר — ואז היא מחזירה null, וכל שיוך נדחה ב"אינכם מאושרים
     * לשיוך כרטיס בחלוקה זו". שלוחת הטלפון כבר זיהתה את החלוקה לפי
     * pickup_open, ואין שום סיבה לחפש אותה שוב לפי שער אחר.
     */
    distributionId?: string | null
  } = {},
): Promise<LinkCardResult> {
  const digits = String(cardNumber ?? '').replace(/\D/g, '')
  if (digits.length !== HOLIDAY_CARD_DIGITS) return { ok: false, linked: false, error: 'מספר הכרטיס אינו תקין' }

  const db = getServiceClient()
  if (!db) return { ok: false, linked: false, error: 'שגיאת שרת' }

  // ⚠️ כשהקורא מסר חלוקה — נבדקת השורה שלה בלבד, ולא שער הרישום.
  let rec: HolidayRecipient
  if (opts.distributionId) {
    const row = await getRecipient(opts.distributionId, beneficiaryId)
    if (!row) return { ok: false, linked: false, error: 'אינכם רשומים לחלוקה זו' }
    if (row.approval_status === 'rejected' || row.approval_status !== 'approved') {
      return { ok: false, linked: false, error: 'אינכם מאושרים לשיוך כרטיס בחלוקה זו' }
    }
    // כרטיס שכבר שויך — לא נוגעים בו, וזו הצלחה מבחינת המתקשר
    if (row.card_number && row.card_linked_at) return { ok: true, linked: false }
    rec = row
  } else {
    const elig = await cardEligibility(beneficiaryId)
    if (!elig.allowed) {
      if (elig.reason === 'already_linked') return { ok: true, linked: false }
      return { ok: false, linked: false, error: 'אינכם מאושרים לשיוך כרטיס בחלוקה זו' }
    }
    rec = elig.recipient
  }

  // 🔴 כרטיס מחלוקה קודמת (תשרי) — נחסם כאן, לפני כל פנייה לנדרים. ראו lib/holidayRetiredCards.
  if (await isRetiredHolidayCard(db, digits, rec.distribution_id)) {
    console.warn(`[holidayCards] retired card blocked rec=${rec.id} card=…${digits.slice(-4)}`)
    await db.from('distribution_recipients').update({ card_link_error: RETIRED_CARD_ERROR }).eq('id', rec.id)
    return { ok: false, linked: false, error: RETIRED_CARD_ERROR }
  }

  // ⚠️ הרשאת החגים ולא הראשית: החגים והיולדות הם שני תקציבים בנדרים
  const creds = await getHolidayNedarimCreds()
  if (!creds) return { ok: false, linked: false, error: 'ממשק נדרים אינו מוגדר' }

  // מזהה נדרים של המשפחה — מהרשומה, ובהיעדרו חיפוש לפי ת"ז ושמירה חזרה, כדי
  // שכרטיס תקין תמיד ישויך גם למשפחה שה-nedarim_id שלה לא נשמר בעבר.
  const { data: ben } = await db
    .from('beneficiaries')
    .select('id, id_number, id_doc_type, spouse_id_number, spouse_doc_type, family_name, full_name, phone, phone2, email, address, city, nedarim_id_holiday')
    .eq('id', beneficiaryId)
    .maybeSingle()
  const bn = ben as BenRow | null

  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 איתור המשפחה בנדרים — ואם אינה קיימת, הקמתה.
  //
  // ⚠️ עד כה רק *חיפשנו*, ומשפחה שלא נמצאה נדחתה ב"המשפחה אינה קיימת
  // בנדרים". אבל runLoadBatch (הטעינה) מקימה משפחה כשאינה קיימת — ולכן
  // מי שכבר נטען עבר, ומי שהגיע לשיוך לפני טעינה נדחה. בפועל: משפחה
  // שנבדקה אתמול עבדה (היא נטענה קודם), ומשפחות היום נכשלו.
  //
  // ⚠️ חיפוש לפי *שתי* הת"ז: המשפחה בנדרים עשויה להיות רשומה על שם
  // בן/בת הזוג, וחיפוש לפי אחת בלבד החזיר null על משפחה שקיימת.
  // ─────────────────────────────────────────────────────────────────────────
  let nedarimId = bn?.nedarim_id_holiday ? String(bn.nedarim_id_holiday) : null

  const lookup = async (): Promise<string | null> => {
    for (const cand of [bn?.id_number, bn?.spouse_id_number].filter(Boolean)) {
      try {
        const hit = await findClientByZeout(creds, String(cand))
        if (hit) return hit
      } catch (e) { console.error('[holidayCards] findClientByZeout failed', e) }
    }
    return null
  }

  if (!nedarimId) nedarimId = await lookup()

  if (!nedarimId) {
    // 🔴 הקמה — אותה התנהגות בדיוק כמו בטעינה (lib/holidayCardLoad).
    const createPick = pickIdForCreate(bn?.id_number, bn?.spouse_id_number, bn?.id_doc_type, bn?.spouse_doc_type)
    const createZeout = createPick?.id_number ?? null
    if (!createZeout) {
      const error = 'אין תעודת זהות ברשומה'
      await db.from('distribution_recipients').update({ card_link_error: error }).eq('id', rec.id)
      return { ok: false, linked: false, error }
    }
    try {
      // ⚠️ Groupe 'חלוקת חגים' — אחרת המשפחה מתערבבת עם משפחות היולדות.
      nedarimId = await saveClientCard(creds, {
        id_number: createZeout,
        id_type: createPick?.id_type,
        family_name: bn?.family_name ?? '',
        full_name: bn?.full_name ?? '',
        phone: bn?.phone, phone2: bn?.phone2, email: bn?.email,
        address: bn?.address, city: bn?.city,
      }, null, 'חלוקת חגים')
    } catch (e) {
      // 🔴 "כבר רשום אצל X" אינו כשל: המשפחה קיימת תחת רשומה אחרת
      // (בדרך כלל בן/בת הזוג) והחיפוש לא מצא אותה. מנסים לאתר שוב.
      const raw = e instanceof Error ? e.message : String(e)
      if (!isAlreadyRegistered(raw)) {
        const error = `הקמת המשפחה בנדרים נכשלה — ${raw}`
        await db.from('distribution_recipients').update({ card_link_error: error }).eq('id', rec.id)
        return { ok: false, linked: false, error }
      }
      nedarimId = await lookup()
      if (!nedarimId) {
        const error = `המשפחה קיימת בנדרים אך לא אותרה — ${raw}`
        await db.from('distribution_recipients').update({ card_link_error: error }).eq('id', rec.id)
        return { ok: false, linked: false, error }
      }
    }
  }

  if (!nedarimId) {
    const error = 'הקמת המשפחה בנדרים לא החזירה מזהה'
    await db.from('distribution_recipients').update({ card_link_error: error }).eq('id', rec.id)
    return { ok: false, linked: false, error }
  }
  if (nedarimId !== bn?.nedarim_id_holiday) {
    await db.from('beneficiaries').update({ nedarim_id_holiday: nedarimId }).eq('id', beneficiaryId)
  }

  let ok = false, message = ''
  try {
    const r = await setMagneticCard(creds, nedarimId, digits, { timeoutMs: 12_000 })
    ok = r.ok; message = r.message
  } catch (e) { message = e instanceof Error ? e.message : String(e) }

  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 מזהה שמור שנדרים אינה מכירה — מאתרים מחדש ומנסים שוב.
  //
  // ⚠️ "מספר לקוח לא מוכר" על nedarim_id ששמור אצלנו פירושו שהרשומה
  // בנדרים נמחקה או מוזגה. בלי הניסיון החוזר המשפחה נתקעת לנצח על מזהה
  // מת, והשגיאה נראית כתקלת מערכת במקום כנתון מיושן.
  // ─────────────────────────────────────────────────────────────────────────
  if (!ok && /לא מוכר|לא נמצא|not found/i.test(message)) {
    // ⚠️ קודם איתור מחדש, ואם גם הוא ריק — הקמה.
    //
    // 🔴 בלי ההקמה המשפחה נתקעת לנצח: המזהה השמור מת, החיפוש אינו מוצא
    // דבר (הרשומה נמחקה בנדרים), ואנחנו לא מנסים להקים כי nedarim_id
    // *כן* קיים אצלנו. זה בדיוק מה שקרה לנחמן — נכשל שוב ושוב.
    let fresh = await lookup()
    if (!fresh) {
      const createPick = pickIdForCreate(bn?.id_number, bn?.spouse_id_number, bn?.id_doc_type, bn?.spouse_doc_type)
      const createZeout = createPick?.id_number ?? null
      if (createZeout) {
        try {
          fresh = await saveClientCard(creds, {
            id_number: createZeout,
            id_type: createPick?.id_type,
            family_name: bn?.family_name ?? '',
            full_name: bn?.full_name ?? '',
            phone: bn?.phone, phone2: bn?.phone2, email: bn?.email,
            address: bn?.address, city: bn?.city,
          }, null, 'חלוקת חגים')
          console.warn(`[holidayCards] nedarim_id ${nedarimId} מת — המשפחה הוקמה מחדש כ-${fresh}`)
        } catch (e) {
          const raw = e instanceof Error ? e.message : String(e)
          // "כבר רשום" — קיימת תחת רשומה אחרת; מאתרים שוב.
          if (isAlreadyRegistered(raw)) fresh = await lookup()
          else console.error('[holidayCards] הקמה מחדש נכשלה:', raw)
        }
      }
    }
    if (fresh && fresh !== nedarimId) {
      console.warn(`[holidayCards] nedarim_id ${nedarimId} אינו מוכר — מאותר מחדש כ-${fresh}`)
      nedarimId = fresh
      await db.from('beneficiaries').update({ nedarim_id_holiday: fresh }).eq('id', beneficiaryId)
      try {
        const r2 = await setMagneticCard(creds, fresh, digits, { timeoutMs: 12_000 })
        ok = r2.ok; message = r2.message
      } catch (e) { message = e instanceof Error ? e.message : String(e) }
    }
  }

  if (!ok) {
    // ייתכן שנדרים כן קישר והחזיר שגיאה — מאמתים בשליפה חוזרת לפני דיווח כשל
    ok = await cardLinkedInNedarim(creds, nedarimId, digits)
  }
  if (!ok) {
    console.error(`[holidayCards] setMagneticCard failed: ${message}`)
    await db.from('distribution_recipients')
      .update({ card_link_error: `שיוך הכרטיס נכשל — תגובת נדרים: ${message}` })
      .eq('id', rec.id)
    return { ok: false, linked: false, error: message || 'שגיאה טכנית' }
  }

  // ─────────────────────────────────────────────────────────────────────────
  // 🔴 השיוך אושר בנדרים — נרשם אצלנו *מיד*, וזו הרשומה שמונעת כל פנייה
  // נוספת אליהם על המשפחה הזו.
  //
  // ⚠️ כתיבה שנכשלה אינה "אזהרה בלוג": כל עוד card_number ריק אצלנו, השער
  // בשלוחה (`if (rec.card_number)`) אינו תופס, והשיחה הבאה של אותה משפחה
  // רצה שוב את כל המסלול — חיפוש, הקמה ושיוך — על כרטיס שכבר משויך. זה
  // מכפיל פניות לנדרים בדיוק על מי שכבר סיים, וזה מה שהציף אותם ב-15.09.
  //
  // ⚠️ ניסיון חוזר אחד לכתיבה לפני שמוותרים: תקלת רשת רגעית מול המסד היא
  // בדיוק המקרה שיוצר את הפער, והיא גם בדיוק המקרה שניסיון שני פותר.
  // ─────────────────────────────────────────────────────────────────────────
  const linkedRow = {
    card_number: digits,
    card_linked_at: new Date().toISOString(),
    card_link_error: null,
    card_linked_phone: opts.phone ?? null,
  }
  // 🔴 כתיבה מותנית: רק אם לשורה עוד אין כרטיס משויך (card_linked_at ריק).
  // שתי שיחות מקבילות עם שני כרטיסים שונות היו דורסות זו את זו, והכרטיס
  // שנשמר אצלנו לא היה הכרטיס שנטען.
  // ⚠️ לפי card_linked_at ולא card_number: מספר בלי חותמת שיוך הוא "כרטיס
  // מת" שמותר לשייך מחדש (ראו decideCardEligibility).
  const writeLinked = () => db.from('distribution_recipients')
    .update(linkedRow).eq('id', rec.id).is('card_linked_at', null).select('id')
  let w = await writeLinked()
  if (w.error) w = await writeLinked()
  const upErr = w.error
  if (!upErr && !w.data?.length) {
    // לא נכתב — כבר יש כרטיס משויך. אותו כרטיס (ניסיון חוזר שהצליח) = הצלחה.
    const { data: cur } = await db.from('distribution_recipients')
      .select('card_number').eq('id', rec.id).maybeSingle()
    const existing = String((cur as { card_number?: string | null } | null)?.card_number ?? '')
    if (existing !== digits) {
      console.error(`[holidayCards] 🔴 לשורה כבר משויך כרטיס אחר rec=${rec.id} new=${digits.slice(-4)} existing=${existing.slice(-4)}`)
      return { ok: false, linked: false, error: 'למשפחה כבר משויך כרטיס אחר' }
    }
  }
  if (upErr) {
    // 🔴 הכרטיס שויך בנדרים ואצלנו הרשומה ריקה — פער שגורר פנייה חוזרת
    // לנדרים בשיחה הבאה. נרשם כשגיאה מפורשת כדי שיימצא במסך התקלות.
    console.error(`[holidayCards] 🔴 שויך בנדרים אך לא נשמר אצלנו rec=${rec.id} card=${digits}:`, upErr.message)
    return { ok: true, linked: true, error: upErr.message }
  }
  return { ok: true, linked: true }
}

async function cardLinkedInNedarim(
  creds: NonNullable<Awaited<ReturnType<typeof getHolidayNedarimCreds>>>,
  nedarimId: string,
  digits: string,
): Promise<boolean> {
  try {
    const full = await getClientCardFull(creds, nedarimId)
    const cards = Array.isArray((full as { Cards?: unknown } | null)?.Cards)
      ? (full as { Cards: Record<string, unknown>[] }).Cards
      : []
    return cards.some(c => !c.RemovedDate
      && [c.MagneticCard, c.CardNumber].some(v => String(v ?? '').replace(/\D/g, '') === digits))
  } catch { return false }
}
