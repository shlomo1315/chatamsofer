import type { SupabaseClient } from '@supabase/supabase-js'
import { deliverMail } from '@/lib/sendMail'
import { mailFor } from '@/lib/departments'
import { maternityCardEmail } from '@/lib/emailTemplates'
import { getNedarimCreds, findClientByZeout, saveClientCard, addTlush, getClientCard, getMaternityLimitedId } from '@/lib/nedarim'
import { pickIdForCreate } from '@/lib/holidayClientCreate'
import { NedarimGuardError, GUARD_PAUSED_MESSAGE } from '@/lib/nedarimGuard'
import { acquireLoadGuard, confirmLoadGuard, releaseLoadGuard, previousTlushStillActive } from '@/lib/maternityLoadGuard'
import { logActivity } from '@/lib/activityLog'
import { consumeOneCard, getStockBalance } from '@/lib/cardStock'
import { maybeSendLowStockAlert } from '@/lib/cardStockAlert'
import { isAwaitingCard, AWAITING_SELECT, type AwaitingAid } from '@/lib/awaitingFilter'
import { fetchAllRows } from '@/lib/fetchAllRows'
import { createLoadPacer } from '@/lib/loadPacer'
import { claimCardLoad } from '@/lib/cardLoadClaim'
import { reviveLookupOrder, isUnknownClient } from '@/lib/holidayClientCreate'

// סכום הטעינה הקבוע ליולדת בעת אישור הלידה
export const MATERNITY_LOAD_AMOUNT = 600

// בעת אישור לידה: לנכות כרטיס מהמלאי הגלובלי (אטומי), ואם יש מלאי — לוודא שהמשפחה קיימת
// בנדרים (לפי ת.ז, אחרת להקים אותה) ולהטעין 600 ₪ לארנק. אם אין מלאי → היולדת נכנסת לתור
// "ממתין למלאי", לא נטען כלום ולא נשלח שובר כרטיס (רק שובר בית החלמה נשלח בנפרד).
// שיוך הכרטיס הפיזי/מוקד נעשה בהמשך ידנית. best-effort — לא חוסם את אישור הלידה.
export async function loadMaternityCardOnApproval(
  admin: SupabaseClient, aidId: string, amount = MATERNITY_LOAD_AMOUNT,
  opts: { deferLowStockAlert?: boolean } = {},
): Promise<{ ok: boolean; notConfigured?: boolean; already?: boolean; awaitingStock?: boolean; notWanted?: boolean; guardPaused?: boolean; error?: string; clientId?: string | null }> {
  const { data: aid } = await admin
    .from('maternity_aids')
    .select('id, beneficiary_id, card_balance, card_load_status, card_load_error, card_tlush_id, birth_date, wants_food_card')
    .eq('id', aidId).maybeSingle()
  if (!aid) return { ok: false, error: 'התיק לא נמצא' }

  // 🔴 יולדת שסימנה "הבראה בלבד" אינה מקבלת כרטיס — לא טעינה ולא שובר.
  //
  // הבדיקה הזו לא הייתה כאן כלל: הפונקציה כלל לא שלפה את wants_food_card,
  // ולכן כל קריאה אליה הטעינה 600 ₪ ללא תלות בבחירת היולדת. התוצאה בשטח:
  // יולדת שביקשה הבראה בלבד קיבלה כרטיס נטען *וגם* מייל עם שובר כרטיס מזון.
  // מעבר להטרדה, זו הוצאה של כרטיס מהמלאי המוגבל על מי שלא ביקשה אותו.
  //
  // ⚠️ הבדיקה כאן ולא רק אצל הקורא: יש ארבעה קוראים (אישור בקשה, שינוי
  // סטטוס ידני, ניסיון חוזר לכרטיסים שנכשלו, וחידוש מלאי). תיקון אצל אחד
  // מהם היה משאיר את השאר פתוחים — וזה בדיוק מה שקרה כאן.
  //
  // ⚠️ !== false ולא === true: בקשות שנוצרו לפני הוספת השדה שומרות
  // undefined/null, ופירושן "רוצה" — תאימות לאחור, כמו בכל שאר המערכת.
  if ((aid as { wants_food_card?: boolean | null }).wants_food_card === false) {
    await logActivity(admin, {
      action: 'maternity_card_skipped_not_wanted', entityType: 'maternity_aid', entityId: aid.id,
      details: { reason: 'wants_food_card=false' },
    })
    return { ok: true, notWanted: true }
  }
  // ⚠️ 'unloaded' אינו "כבר נטען": זהו תיק שהטעינה שלו *בוטלה* (שינוי סטטוס או
  // תום שישה שבועות), ו-card_tlush_id נשמר בו לתיעוד. בלי הבדיקה הזו אישור
  // מחודש של אותה לידה היה מחזיר "כבר נטען", המשפחה הייתה נשארת עם כרטיס ריק
  // ואיש לא היה יודע — כי מבחינת המסך הטעינה בוצעה.
  const unloaded = aid.card_load_status === 'unloaded'
  if (!unloaded && (aid.card_load_status === 'loaded' || aid.card_tlush_id)) return { ok: true, already: true } // כבר נטען

  // ⚠️ כל יציאה בכישלון חייבת להשאיר עקבות על התיק. קודם היו כאן ארבעה
  // מסלולי יציאה שלא כתבו כלום — כשל בניכוי המלאי, נדרים לא מוגדר, והמשפחה
  // לא נמצאה. במקרים האלה card_status נשאר 'pending', המסך הציג "ממתין"
  // כאילו משהו עוד עתיד לקרות, ובפועל שום דבר לא היה ממתין: היולדת נשארה
  // בלי כרטיס, בלי הודעת שגיאה ובלי דרך לדעת שמשהו נכשל.
  const markFailed = async (err: string, stage: string) => {
    await admin.from('maternity_aids')
      .update({ card_load_status: 'failed', card_load_error: err, updated_at: new Date().toISOString() })
      .eq('id', aid.id)
    await logActivity(admin, {
      action: 'maternity_card_load_failed', entityType: 'maternity_aid', entityId: aid.id,
      details: { stage, error: err },
    })
  }

  // 🔴 נעילה אטומית: שתי קריאות מקבילות (אישור כפול, ניסיון חוזר, שינוי סטטוס)
  // עברו שתיהן את הבדיקה "כבר נטען" למעלה והטעינו 600 ₪ פעמיים (14.10, 150ms הפרש).
  // רק קריאה אחת מצליחה להעביר את התיק ל-pending; התנאי בתוך ה-UPDATE עצמו.
  // pending ישן (קריסה באמצע) משתחרר אחרי 10 דקות, כדי שתיק לא ייתקע לנצח.
  const claim = await claimCardLoad(admin, aid.id, aid.card_load_status, { card_load_error: null, updated_at: new Date().toISOString() })
  if (claim.error) {
    console.error(`[loadMaternityCard] aid=${aid.id} נעילת הטעינה נכשלה:`, claim.error)
    return { ok: false, error: `נעילת הטעינה נכשלה: ${claim.error}` }
  }
  if (!claim.claimed) return { ok: true, already: true } // קריאה אחרת טוענת או כבר טענה
  // יציאה בלי טעינה (אין מלאי): מחזירים את המצב הקודם כדי שלא יישאר pending
  const releaseLock = async () => {
    await admin.from('maternity_aids')
      .update({ card_load_status: aid.card_load_status ?? null })
      .eq('id', aid.id)
  }

  // ⚠️ המלאי נבדק לפני הכל — לפני נדרים ולפני כל פנייה חיצונית.
  // אין מלאי → היולדת נכנסת לתור ההמתנה ולא נוגעים בנדרים בכלל.
  // ה-600 ₪ ייטענו רק כשיתחדש המלאי, דרך processAwaitingStock.
  // ⚠️ בדיקת מלאי מקדימה לפני הניכוי האטומי: אם המלאי 0, יוצאים מיד
  // לתור ההמתנה בלי לגעת בנדרים. הניכוי עצמו עדיין אטומי (מונע מרוץ),
  // אך הבדיקה המוקדמת מבטיחה שגם כשל בניכוי לא ידלג לטעינה.
  const stockNow = await getStockBalance(admin)
  if (stockNow <= 0) {
    await admin.from('maternity_aids')
      .update({ card_status: 'awaiting_stock', updated_at: new Date().toISOString() })
      .eq('id', aid.id)
    await logActivity(admin, { action: 'maternity_card_awaiting_stock', entityType: 'maternity_aid', entityId: aid.id, details: { reason: 'no_stock_precheck' } })
    await releaseLock()
    return { ok: true, awaitingStock: true }
  }

  let remaining: number | null
  try {
    remaining = await consumeOneCard(admin, { reason: 'birth_approval', aidId: aid.id })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'שגיאת מלאי'
    await markFailed(msg, 'consume_stock')
    return { ok: false, error: msg }
  }
  if (remaining === null) {
    // אין מלאי כרטיסים — לתור "ממתין למלאי", ללא טעינה בנדרים.
    await admin.from('maternity_aids').update({ card_status: 'awaiting_stock', updated_at: new Date().toISOString() }).eq('id', aid.id)
    await logActivity(admin, { action: 'maternity_card_awaiting_stock', entityType: 'maternity_aid', entityId: aid.id, details: { reason: 'no_stock_on_approval' } })
    await releaseLock()
    return { ok: true, awaitingStock: true }
  }

  // רק עכשיו — יש כרטיס פנוי — ניגשים לנדרים.
  // אם נדרים אינו מוגדר, מחזירים את הכרטיס שנוכה כדי שלא ייבלע.
  const creds = await getNedarimCreds()
  if (!creds) {
    try {
      await admin.from('card_stock_ledger').insert({
        delta: 1, reason: 'adjust', aid_id: aid.id,
        note: 'החזרה אוטומטית — נדרים אינו מוגדר',
      })
    } catch { /* החזרה best-effort */ }
    await markFailed('נדרים אינו מוגדר — לא ניתן להטעין את הכרטיס', 'nedarim_not_configured')
    return { ok: false, notConfigured: true }
  }

  // ירדנו למלאי נמוך? נשלח התראה (best-effort, לא חוסם)
  // ⚠️ בחלוקה לממתינות ההתראה נדחית לסוף (processAwaitingStock): אחרת מלאי
  // שירד 50, 49, ... היה שולח "מלאי נמוך" באמצע החלוקה, לפי מספר שאינו סופי.
  if (!opts.deferLowStockAlert) await maybeSendLowStockAlert(admin, remaining)

  const { data: b } = await admin
    .from('beneficiaries')
    .select('id, full_name, family_name, id_number, id_doc_type, spouse_id_number, spouse_doc_type, address, city, phone, phone2, email, nedarim_id')
    .eq('id', aid.beneficiary_id).maybeSingle()
  if (!b) {
    // הכרטיס כבר נוכה מהמלאי — מחזירים אותו כדי שלא ייבלע
    try { await admin.from('card_stock_ledger').insert({ delta: 1, reason: 'adjust', aid_id: aid.id, note: 'החזרה אוטומטית — המשפחה לא נמצאה' }) } catch { /* best-effort */ }
    await markFailed('המשפחה לא נמצאה במערכת', 'beneficiary_missing')
    return { ok: false, error: 'המשפחה לא נמצאה' }
  }

  // אם הטעינה בנדרים תיכשל אחרי שכבר ניכינו כרטיס — מחזירים אותו למלאי (delta +1),
  // כדי שכרטיס לא "יבלע" בלי שהיולדת קיבלה בפועל.
  const restoreCard = async () => {
    try { await admin.from('card_stock_ledger').insert({ delta: 1, reason: 'adjust', aid_id: aid.id, note: 'החזרה אוטומטית — טעינת נדרים נכשלה' }) }
    catch { /* החזרה best-effort */ }
  }

  // 1) איתור/הקמת המשפחה בנדרים לפי ת.ז
  // ⚠️ נפילה-לאחור לת"ז האשה: היולדת היא האשה, ובחלק מהרשומות ת"ז הבעל
  // ריקה. חיפוש לפי id_number בלבד נכשל אז ב"שגיאה באיתור משפחה", והכרטיס
  // לא נטען. saveClientCard דורש Zeout — בלעדיו גם ההקמה נכשלת.
  // ⚠️ מעדיפים ת"ז ישראלית על דרכון כשיש שתיים: נדרים מחפש בעיקר לפי Zeout,
  // ומשפחה שהוקמה על דרכון בלבד קשה יותר לאיתור בהמשך. אם *שתיהן* דרכונים
  // (או שיש רק אחת) — נשלח מה שיש, והוא ינותב למזהה ג'.
  // 🔴 19.12: לפי סוג המסמך שבכרטסת — דרכון בספרות בלבד נשלח קודם ל-Zeout ונדחה.
  const picked = pickIdForCreate(b.id_number, b.spouse_id_number, b.id_doc_type, b.spouse_doc_type)
  const zeout = picked?.id_number ?? null
  const idType = picked?.id_type ?? null
  let clientId = b.nedarim_id ? String(b.nedarim_id) : null
  try {
    // ⚠️ החיפוש (GetClient_Table) עלול להיכשל מצד נדרים. זה אינו סיבה
    // לוותר: אם ההקמה/עדכון (SaveClientCard) מצליחה — המשפחה קיימת
    // ומקבלת ClientId. קודם כשל החיפוש הפיל את כל התהליך.
    // ⚠️ מחפשים לפי שתי הת"ז (בעל ואשה) ולא לפי אחת: המשפחה בנדרים עשויה
    // להיות רשומה על שם בן/בת הזוג. חיפוש לפי ת"ז אחת בלבד החזיר null, המערכת
    // ניסתה להקים משפחה קיימת, ונדרים דחו ב"מספר זהות זה כבר רשום אצל X".
    for (const candidate of [b.id_number, b.spouse_id_number].filter(Boolean)) {
      if (clientId) break
      try {
        clientId = await findClientByZeout(creds, String(candidate))
      } catch (e) {
        console.error('[maternityCards] חיפוש המשפחה בנדרים נכשל — ממשיכים להקמה:',
          e instanceof Error ? e.message : e)
      }
    }
    // ⚠️ SaveClientCard משמש גם כ"הקמה אם לא קיימת" וגם כעדכון: נדרים
    // מחזירים ClientId בשני המקרים. לכן אין צורך לבדוק קיום מראש.
    if (!clientId) clientId = await saveClientCard(creds, { ...b, id_number: zeout, id_type: idType })
    if (clientId && clientId !== b.nedarim_id) await admin.from('beneficiaries').update({ nedarim_id: clientId }).eq('id', b.id)
  } catch (e) {
    // ⚠️ "מספר זהות זה כבר רשום אצל X" — המשפחה כבר קיימת בנדרים תחת רשומה
    // אחרת (בדרך כלל הבעל). זו אינה שגיאה אמיתית אלא בדיוק המצב שאנחנו רוצים:
    // יש שם לקוח עם אותה ת"ז. עד כה החיפוש נכשל, ההקמה נדחתה, וההטענה נעצרה —
    // והיולדת נשארה בלי כרטיס למרות שיש מלאי. מנסים לאתר אותו ולהשתמש בו.
    const raw = e instanceof Error ? e.message : String(e)
    if (/כבר רשום|already (exists|registered)/i.test(raw)) {
      // ⚠️ מנסים את שתי הת"ז — הבעל והאשה. המשפחה בנדרים עשויה להיות רשומה
      // על שם בן/בת הזוג ("כבר רשום אצל <שם הבעל>"), ואז חיפוש לפי ת"ז אחת
      // בלבד מחמיץ אותה בדיוק במקרה שבו אנחנו יודעים בוודאות שהיא קיימת.
      for (const candidate of [b.id_number, b.spouse_id_number].filter(Boolean)) {
        try {
          const existing = await findClientByZeout(creds, String(candidate))
          if (existing) {
            clientId = existing
            if (existing !== b.nedarim_id) await admin.from('beneficiaries').update({ nedarim_id: existing }).eq('id', b.id)
            console.warn(`[maternityCards] ת"ז ${candidate} כבר רשומה בנדרים — שויכה ללקוח ${existing}`)
            break
          }
        } catch (e2) {
          console.error('[maternityCards] איתור הלקוח הקיים בנדרים נכשל:', e2 instanceof Error ? e2.message : e2)
        }
      }
    }
    if (clientId) {
      // אותר לקוח קיים — ממשיכים להטענה כרגיל
    } else {
    await restoreCard()
    const base = e instanceof Error ? e.message : 'שגיאת נדרים'
    // ⚠️ "כבר רשום אצל X" נקרא כמו הצלחה ("אז מצוין, תטעין לו!") ולכן חייב
    // הסבר: הגענו לכאן רק אחרי שחיפשנו את X לפי שתי הת"ז ולא מצאנו אותו
    // ברשימת המשפחות. כלומר הת"ז תפוסה בנדרים אצל רשומה שאיננו מזהים —
    // בדרך כלל ת"ז שגויה באחד הצדדים. בלי המשפט הזה אין מה לעשות עם השגיאה.
    const msg = /כבר רשום|already (exists|registered)/i.test(base)
      ? `${base} — חיפשנו את הלקוח הזה בנדרים לפי ת"ז הבעל והאשה ולא מצאנו אותו. יש לבדוק בנדרים אצל מי הת"ז רשומה, ולתקן את הת"ז בכרטסת או לשייך ידנית.`
      : base
    console.error('[maternityCards] הקמת/עדכון המשפחה בנדרים נכשלה:', msg, { zeout, aidId: aid.id })
    // ⚠️ קודם כשל *בהקמת המשפחה* לא נכתב ל-card_load_error (רק כשלי *הטעינה*
    // נכתבו) — לכן הכשל "נבלע": האבחון הראה lastLoadError=null והיולדת נשארה
    // בלי כרטיס ובלי הסבר. עכשיו כל כשל בהקמה מסומן, כדי שהשורש יהיה גלוי.
    await admin.from('maternity_aids')
      .update({ card_load_status: 'failed', card_load_error: `הקמת משפחה בנדרים: ${msg}` })
      .eq('id', aid.id)
    await logActivity(admin, { action: 'maternity_card_load_failed', entityType: 'maternity_aid', entityId: aid.id, details: { stage: 'save_client', zeout, error: msg } })
    return { ok: false, error: `נדרים: ${msg}` }
    }
  }
  if (!clientId) {
    await restoreCard()
    const err = zeout
      ? 'לא ניתן לאתר או להקים את המשפחה בנדרים'
      : 'למשפחה אין תעודת זהות במערכת — לא ניתן להקים אותה בנדרים'
    // אותו טיפול — לסמן את הכשל כדי שלא ייעלם מהאבחון
    await admin.from('maternity_aids')
      .update({ card_load_status: 'failed', card_load_error: err })
      .eq('id', aid.id)
    await logActivity(admin, { action: 'maternity_card_load_failed', entityType: 'maternity_aid', entityId: aid.id, details: { stage: 'save_client_null', zeout, error: err } })
    return { ok: false, error: err }
  }

  // 2) הטענת הזכאות — משויכת לקבוצת "הגבלת חנויות" של עזר יולדות (LimitedId)
  const limitedId = await getMaternityLimitedId()
  let result: Awaited<ReturnType<typeof addTlush>>

  // ⚠️ nedarim_id שמור אצלנו עלול להיות מיושן — המשפחה נמחקה/אוחדה בנדרים.
  // אז addTlush נכשל ב"שגיאה באיתור משפחה" והכרטיס לא נטען לעולם.
  // מזהים את המצב, מקימים מחדש עם אותה ת"ז, ומנסים שוב פעם אחת.
  const reviveClient = async (): Promise<string | null> => {
    // ─────────────────────────────────────────────────────────────────────
    // 🔴 קודם מחפשים, ורק אחר כך מקימים.
    //
    // ⚠️ קודם הפונקציה קראה ישר ל-saveClientCard עם clientId=null, כלומר
    // ביקשה מנדרים *להקים משפחה חדשה*. אבל המשפחה קיימת שם — רק המזהה
    // ששמור אצלנו כבר אינו תקף. נדרים דחו ב"מספר זהות זה כבר רשום אצל
    // <אותה משפחה בדיוק>", ההקמה נכשלה, ההטענה נעצרה, והיולדת נשארה בלי
    // כרטיס. זו הייתה לולאה סגורה: הטעינה נכשלת → מנסה להקים → נדחה כי
    // כבר קיים → הטעינה נכשלת שוב, בכל ריצה מחדש.
    //
    // ⚠️ מחפשים לפי שתי הת"ז (בעל ואשה): המשפחה בנדרים רשומה לעתים על
    // שם בן/בת הזוג, וחיפוש לפי אחת בלבד מחמיץ אותה בדיוק כשידוע לנו
    // בוודאות שהיא שם.
    // ─────────────────────────────────────────────────────────────────────
    for (const candidate of reviveLookupOrder(b.id_number, b.spouse_id_number)) {
      try {
        const existing = await findClientByZeout(creds, candidate)
        if (existing) {
          if (existing !== b.nedarim_id) {
            await admin.from('beneficiaries').update({ nedarim_id: existing }).eq('id', b.id)
          }
          console.warn(`[maternityCards] nedarim_id ${b.nedarim_id} אינו תקף — המשפחה אותרה מחדש כ-${existing}`)
          return existing
        }
      } catch (e) {
        console.error('[maternityCards] איתור המשפחה בנדרים נכשל:', e instanceof Error ? e.message : e)
      }
    }

    // לא נמצאה כלל — עכשיו ההקמה מוצדקת.
    try {
      const fresh = await saveClientCard(creds, { ...b, id_number: zeout, id_type: idType }, null)
      if (fresh && fresh !== b.nedarim_id) {
        await admin.from('beneficiaries').update({ nedarim_id: fresh }).eq('id', b.id)
        console.warn(`[maternityCards] nedarim_id ${b.nedarim_id} לא זוהה — הוקם מחדש כ-${fresh}`)
      }
      return fresh
    } catch (e) {
      console.error('[maternityCards] הקמה מחדש בנדרים נכשלה:', e instanceof Error ? e.message : e)
      return null
    }
  }

  // 🔴 חסם בבסיס הנתונים (ראו maternityLoadGuard): לפני הפנייה לנדרים.
  // תיק שנפרק נטען מחדש רק אם הטעינה הקודמת באמת כבר לא פעילה בנדרים.
  if (unloaded && aid.card_tlush_id) {
    const still = await previousTlushStillActive(creds, clientId, String(aid.card_tlush_id))
    if (still !== false) {
      const err = still ? 'הטעינה הקודמת עדיין פעילה בנדרים — לא נטען שוב' : 'לא ניתן לאמת מול נדרים שהטעינה הקודמת בוטלה — לא נטען שוב'
      await restoreCard(); await releaseLock()
      await admin.from('maternity_aids').update({ card_load_error: err }).eq('id', aid.id)
      await logActivity(admin, { action: 'maternity_card_load_blocked', entityType: 'maternity_aid', entityId: aid.id, details: { reason: 'previous_tlush_active', tlushId: aid.card_tlush_id, still } })
      return { ok: false, error: err, clientId }
    }
    await releaseLoadGuard(admin, aid.id) // הפריקה אומתה: מותר להחזיק חסם חדש
  }
  let guard = await acquireLoadGuard(admin, aid.id)
  // ריפוי: תיקים שהשומר עצר לפני התיקון נשארו עם חסם תפוס ו"לא ודאי".
  // הפנייה לא יצאה לנדרים (השגיאה נזרקת לפני השליחה), ולכן בטוח לשחרר.
  if (guard === 'held' && String(aid.card_load_error ?? '').startsWith(GUARD_PAUSED_MESSAGE)) {
    await releaseLoadGuard(admin, aid.id)
    guard = await acquireLoadGuard(admin, aid.id)
  }
  if (guard !== 'acquired') {
    await restoreCard(); await releaseLock()
    await logActivity(admin, { action: 'maternity_card_load_blocked', entityType: 'maternity_aid', entityId: aid.id, details: { reason: guard === 'held' ? 'guard_held' : 'guard_error' } })
    if (guard === 'held') {
      // 🔴 חסם תפוס בלי טעינה מאושרת (אין card_tlush_id — אחרת היינו יוצאים מוקדם למעלה)
      // אינו "כבר נטען". החזרת הצלחה כאן השאירה יולדות עם card_load_status='failed',
      // בלי שגיאה ובלי כרטיס, והמערכת הטלפונית השמיעה "לא מזהה" (7.11, 12 תיקים).
      // לא משחררים אוטומטית: ייתכן שהפנייה לנדרים יצאה. נדרש אימות מול נדרים.
      const err = 'קיים חסם טעינה תפוס בלי טעינה מאושרת — יש לאמת בנדרים אם נטענו 600 ₪ לפני שחרור החסם'
      await admin.from('maternity_aids').update({ card_load_status: 'failed', card_load_error: err, updated_at: new Date().toISOString() }).eq('id', aid.id)
      return { ok: false, error: err, clientId }
    }
    return { ok: false, error: 'חסם הטעינה לא זמין — לא נטען', clientId }
  }

  try {
    result = await addTlush(creds, clientId, amount, undefined, 'הטענת זכאות יולדת (אישור לידה) — היכל החתם סופר', limitedId)
    if (!result.ok && isUnknownClient(result.message)) {
      const revived = await reviveClient()
      if (revived) {
        clientId = revived
        result = await addTlush(creds, clientId, amount, undefined, 'הטענת זכאות יולדת (אישור לידה) — היכל החתם סופר', limitedId)
      }
    }
  } catch (e) {
    // 🔴 השומר עצר *לפני* שהפנייה יצאה לנדרים — כישלון ודאי, לא "לא ודאי".
    // קודם זה נרשם כמצב לא ודאי והחסם נשאר. בסבב הבא החסם התפוס נקרא
    // "כבר נטען", והיולדת קיבלה שובר בלי שהכרטיס נטען (7.11.2026, 12 תיקים).
    if (e instanceof NedarimGuardError) {
      await releaseLoadGuard(admin, aid.id)
      await restoreCard()
      await admin.from('maternity_aids').update({ card_load_status: 'failed', card_load_error: e.message }).eq('id', aid.id)
      return { ok: false, guardPaused: true, error: e.message, clientId }
    }
    // ⚠️ חריגה באמצע הפנייה = מצב לא ודאי: החסם נשאר, ודרושה בדיקה ידנית בנדרים.
    const msg = (e instanceof Error ? e.message : String(e)) + ' (לא ודאי אם נטען — לבדוק בנדרים לפני טעינה חוזרת)'
    await restoreCard()
    await admin.from('maternity_aids').update({ card_load_status: 'failed', card_load_error: msg }).eq('id', aid.id)
    await logActivity(admin, { action: 'maternity_card_load_failed', entityType: 'maternity_aid', entityId: aid.id, details: { amount, clientId, error: msg } })
    return { ok: false, error: msg, clientId }
  }
  if (!result.ok) {
    await releaseLoadGuard(admin, aid.id) // כישלון ודאי (נדרים דחו)
    await restoreCard()
    await admin.from('maternity_aids').update({ card_load_status: 'failed', card_load_error: result.message }).eq('id', aid.id)
    await logActivity(admin, { action: 'maternity_card_load_failed', entityType: 'maternity_aid', entityId: aid.id, details: { amount, clientId, error: result.message } })
    return { ok: false, error: result.message, clientId }
  }

  await confirmLoadGuard(admin, aid.id, result.tlushId)
  // 3) רענון יתרה ועדכון התיק
  let newBalance = (Number(aid.card_balance) || 0) + amount
  try { const card = await getClientCard(creds, clientId); if (card?.totalFreeAmount != null) newBalance = card.totalFreeAmount } catch { /* אומדן */ }
  await admin.from('maternity_aids').update({
    card_status: 'loaded',
    card_load_status: 'loaded',
    card_tlush_id: result.tlushId,
    card_load_amount: amount,
    card_loaded_at: new Date().toISOString(),
    card_balance: newBalance,
    card_load_error: null,
  }).eq('id', aid.id)

  await logActivity(admin, { action: 'maternity_card_loaded', entityType: 'maternity_aid', entityId: aid.id, details: { amount, clientId, tlushId: result.tlushId, trigger: 'auto_on_approval' } })

  // תזכורות איסוף/שיוך כרטיס — שבועיים אחרי הלידה (וניתן לתזכורת שנייה), אם היולדת
  // לא תשייך את הכרטיס (card_picked_up_at). המועד והתצורה נשלטים ממסך ההגדרות.
  // כל תזכורת בודקת בעצמה לפני השליחה שהכרטיס עדיין לא שויך ומתבטלת אם כן.
  try {
    const { scheduleCardPickupReminders } = await import('./scheduledMail')
    await scheduleCardPickupReminders(aid.id, b.email, aid.birth_date)
  } catch (e) {
    console.error('[maternity-card] תזמון תזכורות איסוף נכשל:', e)
  }

  return { ok: true, clientId }
}

// שולח ליולדת מייל "כרטיס מזון אושר" + שובר הכרטיס (PDF) מצורף (best-effort).
// נקרא כשמלאי מתחדש ויולדת מתור ההמתנה מקבלת את כרטיסה.
// מחזיר האם השובר אכן נשלח. ⚠️ קודם החזירה void ובלעה כל כשל — כך יולדת
// יכלה לקבל כרטיס בלי לדעת עליו, ואיש לא ידע שהמייל לא יצא.
export async function sendCardVoucher(
  admin: SupabaseClient, aidId: string, centerName?: string | null,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data: aid } = await admin
      .from('maternity_aids')
      .select('birth_date, six_weeks_end, eligibility_extended, recovery_end_override, recovery_home, recovery_eligibility_days, is_twins, voucher_serial, birth_type, wants_food_card, beneficiary:beneficiaries(full_name, family_name, spouse_name, id_number, spouse_id_number, address, city, email, phone, spouse_phone)')
      .eq('id', aidId)
      .maybeSingle()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const a = aid as any

    // 🔴 שובר כרטיס מזון ליולדת שביקשה הבראה בלבד — לא נשלח.
    //
    // זו הזרימה השנייה של אותו באג: כאן השובר נשלח ידנית מהמסך (שיוך
    // מוקד / שליחה חוזרת), והבדיקה לא הייתה כאן יותר מאשר בטעינה. יולדת
    // שסימנה "הבראה בלבד" קיבלה מייל עם שובר לכרטיס שאינה אמורה לקבל.
    //
    // ⚠️ !== false ולא === true: רשומות מלפני הוספת השדה = "רוצה".
    if (a?.wants_food_card === false) {
      return { ok: false, error: 'היולדת ביקשה הבראה בלבד — שובר כרטיס מזון לא נשלח' }
    }

    const ben = a?.beneficiary
    if (!ben?.email) return { ok: false, error: 'אין כתובת מייל ליולדת — השובר לא נשלח' }

    // בניית שובר הכרטיס (PDF) לצירוף — best-effort; אם נכשל, נשלח את המייל בלבד
    let attachments: import('@/lib/sendMail').MailAttachment[] | undefined
    try {
      const { buildCardVoucherOnly } = await import('@/lib/maternityVoucher')
      const { recoveryDaysOf } = await import('@/lib/maternity')
      const motherName = [ben.family_name, ben.spouse_name || ben.full_name].filter(Boolean).join(' ') || (ben.full_name ?? '')

      // ⚠️ מוקדי האיסוף — בלעדיהם השובר יוצא עם "רשימת המוקדים תימסר לכם
      // על ידי המזכירות", והיולדת לא יודעת לאן לגשת. אותה שאילתה כמו
      // בזרימת אישור הלידה.
      const { data: ctrs } = await admin
        .from('card_centers')
        .select('name, city, address, pickup_days, pickup_hours')
        .eq('is_active', true)
        .order('name')

      attachments = await buildCardVoucherOnly({
        motherName,
        motherId: ben.spouse_id_number || ben.id_number,
        address: ben.address, city: ben.city, phone: ben.phone, spousePhone: ben.spouse_phone,
        birthDate: a.birth_date, recoveryHome: a.recovery_home,
        recoveryDays: recoveryDaysOf({ recovery_eligibility_days: a.recovery_eligibility_days, is_twins: a.is_twins }),
        serial: a.voucher_serial ?? null,
        sixWeeksEnd: a.six_weeks_end, eligibilityExtended: a.eligibility_extended, recoveryEndOverride: a.recovery_end_override,
        centers: centerName
          ? (ctrs ?? []).filter(c => c.name === centerName)
          : (ctrs ?? []),
        // לידה שקטה — בלי ברכות ובלי המילה "יולדת" בשובר
        silent: (a.birth_type ?? 'live') === 'silent',
      })
    } catch (e) { console.error('[maternityCards] card voucher build failed:', e) }

    const mail = maternityCardEmail(ben, { centerName, phones: [ben.phone, ben.spouse_phone] })
    const sent = await deliverMail(ben.email, mail.subject, mail.html, attachments, mailFor('maternity'))
    if (sent && sent.ok === false) {
      console.error('[maternityCards] voucher mail failed:', sent.error)
      return { ok: false, error: sent.error || 'שליחת השובר נכשלה' }
    }
    if (attachments?.length) {
      const { notifyVouchersByPhone } = await import('@/lib/maternityVoucherCall')
      await notifyVouchersByPhone(admin, aidId, ['card'], ben.email)
    }
    return { ok: true }
  } catch (e) {
    console.error('[maternityCards] voucher mail failed:', e)
    return { ok: false, error: e instanceof Error ? e.message : 'שליחת השובר נכשלה' }
  }
}

// מעבד את תור "ממתין למלאי" מול המלאי הגלובלי: יולדות ותיקות קודם (FIFO). לכל אחת —
// מטעין בפועל בנדרים (loadMaternityCardOnApproval מנכה כרטיס אטומית) ושולח שובר. נעצר
// ברגע שהמלאי אוזל. מחזיר כמה טופלו. נקרא אחרי הוספת מלאי חדש.
export interface AwaitingStockResult {
  processed: number
  /** נכשלו למרות שהיה מלאי — היולדת נשארה בתור ולא קיבלה שובר. */
  failed: number
  /** נדרים אינו מוגדר — אף יולדת לא תטופל עד שיוגדר. */
  notConfigured: boolean
  errors: string[]
}

export async function processAwaitingStock(admin: SupabaseClient): Promise<AwaitingStockResult> {
  const out: AwaitingStockResult = { processed: 0, failed: 0, notConfigured: false, errors: [] }

  let balance = await getStockBalance(admin)
  if (balance <= 0) return out
  // ⚠️ שתי עמודות מסמנות המתנה — card_status (תור גלובלי) ו-card_voucher_status
  // (תור השובר). סינון לפי אחת בלבד השאיר יולדות אמיתיות מחוץ לתור.
  // ⚠️ לא מסתפקים בסימון awaiting_stock: יולדות שאושרו אך נתקעו בסטטוס אחר
  // (pending/approved) מעולם לא נכנסו לתור, ולכן לא קיבלו כרטיס ולא שובר
  // גם אחרי חידוש מלאי. נסרקות כאן כל הלידות המאושרות שטרם נטענו בפועל.
  // 🔴 בדפים (fetchAllRows) ולא בשאילתה אחת: השרת חותך כל תשובה ל-1000 שורות.
  // כשהלידות הפעילות עברו את ה-1000, המיון מהוותיקה לחדשה השאיר את החדשות
  // מחוץ לתשובה, ו-38 יולדות לא נטענו מול מלאי של 250 (5-6.11.2026).
  // ⚠️ id כמיון משני: בלעדיו סדר שורות עם אותו updated_at אינו יציב בין דפים.
  const { rows: candidates, error: candErr } = await fetchAllRows<AwaitingAid & { id: string }>((from, to) =>
    admin
      .from('maternity_aids')
      .select(`id, ${AWAITING_SELECT}`)
      .eq('status', 'active')
      .order('updated_at', { ascending: true }) // ותיקות קודם (FIFO)
      .order('id', { ascending: true })
      .range(from, to))
  if (candErr) console.error('[processAwaitingStock] שליפת הלידות נכשלה:', candErr)

  // ⚠️ לידה מאושרת (status='active') שטרם נטענה — היא ממתינה לכרטיס, נקודה.
  // סינון לפי card_status פספס יולדות שנתקעו ב-'pending' ומעולם לא סומנו
  // awaiting_stock, ולכן לא קיבלו כרטיס ולא שובר גם אחרי חידוש מלאי.
  // החריגים: לידה שקטה (אין לה כרטיס), מי שנדחתה ידנית, ומי שלא ביקשה
  // כרטיס מזון כלל (wants_food_card=false) — לא נטעין לה כרטיס. undefined
  // (בקשות ישנות) = ביקשה, לתאימות לאחור.
  const waiting = candidates.filter(isAwaitingCard)
  if (!waiting.length) return out

  // קבוצות קטנות עם הפסקה, כדי לא לעבור את תקרת השומר (lib/loadPacer.ts)
  const afterLoad = createLoadPacer()
  for (const w of waiting) {
    if (balance <= 0) break
    // loadMaternityCardOnApproval מנכה כרטיס אטומית ומטעין בנדרים. אם אין מלאי → awaitingStock=true.
    const r = await loadMaternityCardOnApproval(admin, w.id, undefined, { deferLowStockAlert: true })
    if (r.awaitingStock) break        // המלאי אזל בדיוק כעת — עוצרים

    // ⚠️ נדרים לא מוגדר → אף יולדת לא תיטען. קודם הלולאה המשיכה בשקט:
    // המלאי נשאר תקוע, היולדות לא קיבלו שובר, ואיש לא ידע. עוצרים ומדווחים.
    if (r.notConfigured) {
      out.notConfigured = true
      out.errors.push('נדרים אינו מוגדר — לא ניתן להטעין כרטיסים')
      break
    }

    // ⚠️ השומר השהה את הפניות לנדרים: כל השאר ייכשלו גם הם. עוצרים,
    // והן ייטענו בסבב הבא.
    if (r.guardPaused) {
      out.failed++
      out.errors.push(`${r.error} (תיק ${String(w.id).slice(0, 8)})`)
      break
    }

    if (!r.ok) {
      // כשל ליולדת ספציפית — הכרטיס הוחזר למלאי. ממשיכים לבאה, אך סופרים ומדווחים.
      out.failed++
      // ⚠️ מזהה התיק נכלל בהודעה: בלעדיו אי אפשר לדעת *איזו* יולדת נכשלה
      // ולמה, וכל אבחון הופך לניחוש.
      const detail = r.error || 'שגיאה לא ידועה'
      console.error(`[processAwaitingStock] aid=${w.id} נכשל:`, detail)
      out.errors.push(`${detail} (תיק ${String(w.id).slice(0, 8)})`)
      continue
    }

    // ⚠️ already = הכרטיס כבר נטען בעבר (card_load_status='loaded'), ולכן לא
    // נוכה כרטיס עכשיו. בלי הטיפול הזה היולדת נשארה תקועה בתור לנצח:
    // הלולאה ספרה "הצלחה", הסטטוס לא נוקה, והשובר לא נשלח. מנקים ושולחים.
    if (r.already) {
      // ⚠️ הכסף כבר נטען בנדרים בעבר, ולכן אין טעינה חוזרת ואין ניכוי
      // כרטיס נוסף — הכרטיס שלה כבר נוכה אז. כאן רק משלימים את מה שלא
      // הושלם: ניקוי הסטטוס ושליחת השובר שלא יצא.
      //
      // 🔴 השובר נשלח פעם אחת בלבד. קודם נשלח מייל בכל ריצה: תיק שהחסם שלו
      // תפוס (טעינה לא ודאית, card_load_status='failed') נשאר בתור לנצח, חוזר
      // כל שעה כ-already, והיולדת קיבלה מייל שובר כל שעה (4-5.11.2026).
      // card_status='loaded' + 'issued' = המסלול הזה כבר שלח לה שובר.
      // הסימון נתפס אטומית *לפני* השליחה, כדי ששתי ריצות מקבילות (התזמון
      // השעתי והוספת מלאי) לא ישלחו שתיהן. שליחה חוזרת — רק ידנית מהמסך.
      if (w.card_status === 'loaded' && w.card_voucher_status === 'issued') continue
      // התנאי: הסימון עדיין כפי שנקרא. בלי or() — ראו cardLoadClaim.ts.
      let mark = admin.from('maternity_aids').update({
        card_status: 'loaded',
        card_voucher_status: 'issued',
        updated_at: new Date().toISOString(),
      }).eq('id', w.id)
      mark = w.card_status == null ? mark.is('card_status', null) : mark.eq('card_status', w.card_status)
      mark = w.card_voucher_status == null ? mark.is('card_voucher_status', null) : mark.eq('card_voucher_status', w.card_voucher_status)
      const { data: mine, error: markErr } = await mark.select('id')
      if (markErr) {
        out.failed++
        console.error(`[processAwaitingStock] aid=${w.id} סימון השובר נכשל:`, markErr.message)
        out.errors.push(`סימון השובר נכשל: ${markErr.message} (תיק ${String(w.id).slice(0, 8)})`)
        continue
      }
      if (!mine?.length) continue   // ריצה אחרת כבר שלחה
      const v = await sendCardVoucher(admin, w.id, null)
      if (!v.ok) {
        // מחזירים את הסימון — אחרת השובר לא יישלח שוב לעולם
        await admin.from('maternity_aids').update({
          card_status: w.card_status ?? null,
          card_voucher_status: w.card_voucher_status ?? null,
        }).eq('id', w.id)
        out.failed++
        out.errors.push(v.error || 'שליחת השובר נכשלה')
        continue
      }
      out.processed++
      continue
    }

    // הטעינה הצליחה → הכרטיס נוכה, שולחים שובר
    await afterLoad()
    const voucher = await sendCardVoucher(admin, w.id, null)
    // ⚠️ הכרטיס כבר נוכה והוטען. אם השובר לא נשלח — היולדת לא יודעת שיש לה
    // כרטיס. נספר ככשל כדי שהמסך יציג זאת, ולא ידווח על הצלחה שקרית.
    if (!voucher.ok) {
      out.failed++
      out.errors.push(voucher.error || 'שליחת השובר נכשלה')
    } else {
      // ניקוי תור השובר — loadMaternityCardOnApproval מעדכן card_status בלבד,
      // ובלי זה היולדת הייתה חוזרת לתור בכל הוספת מלאי.
      await admin.from('maternity_aids')
        .update({ card_voucher_status: 'issued', updated_at: new Date().toISOString() })
        .eq('id', w.id)
      out.processed++
    }
    balance = await getStockBalance(admin)
  }
  // התראת מלאי נמוך פעם אחת, לפי המלאי הסופי אחרי החלוקה. קוראים מחדש:
  // אחרי כשל (continue) המשתנה balance לא מתעדכן.
  await maybeSendLowStockAlert(admin, await getStockBalance(admin))
  return out
}

