// ─────────────────────────────────────────────────────────────────────────────
// מסלול הרישום המלא בשלוחת החגים (טכנוליין) — לחלוקה שמוגדרת "בטלפון בלבד".
//
// הסדר (לבקשת המשתמש, חנוכה תשפ״ז):
//   ת"ז כולל ספרת ביקורת (מיד בכניסה, בלי הודעות לפני)
//   → "הינכם מועברים לרישום לחלוקה…" → "שימו לב, בשלב זה הינכם מועברים למספר שאלות…"
//   → תאריך לידה → מספר טלפון המעודכן במערכת
//   → הצהרת ייחוס ("נכדי החתם סופר דור אחר דור…", 1 לאישור)
//   → הצהרת נזקקות ("לאישור הגשת בקשה", 1 לאישור)
//   → רישום (+ אישור אוטומטי ומייל זכאות) → הודעת סיום וניתוק.
//   בחירת המוקד אינה בשיחה הזו: עדכון לבחירת המוקד יישלח בהמשך.
//
// 🔴 חסר-מצב כמו כל השלוחה: השלב נגזר מהמשתנים שחזרו מהמרכזיה. בכל פנייה
// הזיהוי נבדק מחדש מהערכים שכבר הוקשו, ולכן אי אפשר "לקפוץ" לשלב מאוחר.
//
// ⚠️ שמות משתנים ייחודיים (r_*) — לא משותפים למסלול הרישום הישן או לבירור
// הזכאות, כדי שערך ממסלול אחר באותה שיחה לא ידלג על שאלה.
// ─────────────────────────────────────────────────────────────────────────────
import { isAwaitingFix } from '@/lib/awaitingFix'
import { registerToOpenDistribution, type ActiveDistribution } from '@/lib/holidayDistributions'
import { getDistRules, blockedByDeepReview, type DistRules } from '@/lib/holidayDistRules'
import { asksParentBirth, checkRegistrantBirth, phoneMatches } from '@/lib/holidayPhoneRegistrationRules'
import { notifyHolidayReceived } from '@/lib/holidayNotify'
import { digitsOnly } from '@/lib/idLookup'
import { spokenCenterDetails, spokenCenterName } from '@/lib/holidayCenterSpeech'
import { validateIsraeliId } from '@/lib/validation'
import { getServiceClient } from '@/lib/apiAuth'
import { holidayVoucherFor } from '@/lib/holidayVoucherFor'
import { askDigits, menu, say, hangup } from '../modules'
import { sendFax } from '../interaction'
import { nameFile } from '../voiceFiles'
import { getFaxMode, saveFaxRequest } from '@/lib/holidayFaxRequests'
import type { TlContext, TlFile, TlResponse, TlResult } from '../types'
import { findRegistrantById, findRegistrantByPassportDigits, type Registrant, getRecipient, getSpokenCenter, memberCanRegister, readableName } from './holidaysData'
import { rejectionGate, manualRejectMessage, type RejectFields } from './rejectionGate'

// ⚠️ 6 משתנים ל-3 ניסיונות: אחרי כל ניסיון עלולה להגיע סולמית שנשארה (ראו stage).
const tries6 = (p: string) => [p, `${p}2`, `${p}3`, `${p}4`, `${p}5`, `${p}6`] as const
export const REG_VARS = {
  id: tries6('r_id'),
  birth: tries6('r_bd'),
  phone: tries6('r_ph'),
  lineage: 'r_lin',
  need: 'r_need',
} as const

const LOG = '[telephony:main/holidays:register]'
const ID_DIGITS = 9
const MAX_TRIES = 3

type Vars = Record<string, string | TlFile>
export type RegKit = {
  ctx: TlContext
  files: (key: string, vars?: Vars) => TlFile[]
  end: (key: string, vars?: Vars) => TlResponse[]
}

const tapped = (v: unknown) => String(v ?? '').trim()
function lastAttempt(params: Record<string, string>, vars: readonly string[]): number {
  for (let i = vars.length - 1; i >= 0; i--) if (tapped(params[vars[i]])) return i
  return -1
}
/**
 * 🔴 02.12: "נדחה" בצאצאים = אין גישה לשלוחה כלל (רישום, מוקד, זכאות, שובר בפקס).
 */
export function rejectedFamily(k: RegKit, benId: string): TlResult {
  console.log(`${LOG} callId=${k.ctx.callId} ben=${benId} blocked: rejected`)
  return k.end('family_rejected')
}

/**
 * 🔴 16.12.2026 (שלמה): נדחה ידנית ⇒ "הרישום נדחה" עם הסיבה, וניתוק. נדחה אוטומטית (סדר הדורות) ⇒ עובר (null).
 */
export function rejectedStop(k: RegKit, ben: RejectFields & { id: string }): TlResult | null {
  const g = rejectionGate(ben)
  if (g.kind !== 'manual') return null
  console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} blocked: rejected (manual)`)
  const [key, vars] = manualRejectMessage(g.reason)
  return k.end(key, vars)
}

/** ת"ז תקינה: בדיוק 9 ספרות וספרת ביקורת נכונה. */
export const validPhoneId = (id: string) => id.length === ID_DIGITS && validateIsraeliId(id)

/**
 * הכרטסת לפי מה שהוקש: ת"ז תקינה — לפי הת"ז; אחרת, או כשלא נמצאה — לפי הספרות
 * בלבד של המספר השמור (דרכון עם אותיות או בלעדיהן, ת"ז בלי האפס המוביל).
 * ⚠️ גם אחרי ת"ז תקינה: דרכון "AB123456782" שספרותיו הן במקרה ת"ז תקינה לא
 * נמצא בחיפוש לפי ת"ז. 'invalid' — לא ת"ז תקינה ולא מספר מוכר, כלומר טעות
 * הקשה: ניסיון נוסף כמו קודם.
 */
async function lookupTyped(typed: string): Promise<Registrant | null | 'invalid'> {
  if (validPhoneId(typed)) return (await findRegistrantById(typed)) ?? (await findRegistrantByPassportDigits(typed)) ?? null
  return (await findRegistrantByPassportDigits(typed)) ?? 'invalid'
}

/**
 * שלב הקשה עם עד 3 ניסיונות. מחזיר את הערך האמיתי האחרון שהוקש והאם יש ניסיון נוסף,
 * או בקשה למרכזיה לשאול (שוב). intro מושמע לפני השאלה הראשונה.
 *
 * 🔴 סולמית שנשארה מההקשה הקודמת מגיעה לשאלה הבאה כ-SKIP תוך שבריר שנייה וקוטעת
 * את מה שמתנגן. זו לא תשובה: אם עוד לא הוקש ערך — שואלים שוב עם ה-intro; אם הוקש —
 * מחזירים אותו לבדיקה חוזרת, וכך הודעת השגיאה ("אינו תואם") מושמעת שוב ולא נבלעת.
 */
export function stage(
  k: RegKit, vars: readonly string[], ask: (name: string, lead: TlFile[]) => TlResponse, intro: TlFile[] = [],
): { value: string; attempt: number; retry: (key: string) => TlResult } | { reply: TlResult } {
  const { params } = k.ctx
  const attempt = lastAttempt(params, vars)
  if (attempt < 0) return { reply: ask(vars[0], intro) }
  const canAsk = attempt + 1 < vars.length
  const real = vars.slice(0, attempt + 1).map(v => digitsOnly(params[v])).filter(Boolean)
  if (!real.length && canAsk) return { reply: ask(vars[attempt + 1], intro) }
  const hasNext = canAsk && real.length < MAX_TRIES
  return {
    value: real.at(-1) ?? '',
    attempt: Math.max(real.length - 1, 0),
    retry: (key: string) => (hasNext ? ask(vars[attempt + 1], k.files(key)) : k.end(key)),
  }
}

export async function phoneRegistration(k: RegKit, dist: ActiveDistribution): Promise<TlResult> {
  const { params, callId, phone: callerPhone } = k.ctx
  const rules = await getDistRules(dist.id)

  // ── 1. ת"ז כולל ספרת ביקורת — מיד בכניסה, בלי הודעות לפני ──
  const idStage = stage(k, REG_VARS.id, (name, lead) =>
    askDigits(name, ID_DIGITS, [...lead, ...k.files('reg_ask_id_full')], { min: 1, maskLog: true, post: true }))
  if ('reply' in idStage) return idStage.reply
  const ben = await lookupTyped(idStage.value)
  if (ben === 'invalid') return idStage.retry('id_invalid')
  if (!ben) {
    // ת"ז שלא קיימת באיגוד הצאצאים — הודעה וניתוק, בלי ניסיון נוסף.
    console.log(`${LOG} callId=${callId} id not found`)
    return k.end('reg_id_not_found')
  }
  { const rj = rejectedStop(k, ben); if (rj) return rj }
  if (isAwaitingFix(ben)) return k.end('awaiting_fix')
  if (!memberCanRegister(ben)) return k.end('not_eligible')
  if (blockedByDeepReview(rules, ben.eligibility_status)) {
    console.log(`${LOG} callId=${callId} ben=${ben.id} blocked: deep_review`)
    return k.end('reg_deep_review')
  }
  // כבר רשומים — מיד אחרי הת"ז, בלי שאלות. הבעל והאשה באותה כרטסת, ולכן ת"ז של כל אחד מהם מזהה.
  // ⚠️ מפתח חדש ולא 'already': נוסחים שנשמרו מהמסך גוברים על defaultText.
  const existing = await getRecipient(dist.id, ben.id, 'id, approval_status')
  if (existing) {
    if (existing.approval_status === 'rejected') return k.end('not_eligible')
    console.log(`${LOG} callId=${callId} ben=${ben.id} already registered`)
    return k.end('reg_already_received')
  }

  // ── 2. הודעות המעבר, ואחריהן תאריך לידה: נשואים, של הבעל או של האשה; אחרים, של בעל הת"ז ──
  // ⚠️ הודעות המעבר הן ה-intro של שאלת התאריך: סולמית שנשארה אחרי הת"ז קוטעת אותן,
  // ו-stage משמיע אותן שוב.
  const birthPrompt = asksParentBirth(ben) ? 'reg_ask_birth_couple' : 'reg_ask_birth'
  const bdStage = stage(k, REG_VARS.birth, (name, lead) =>
    askDigits(name, 8, [...lead, ...k.files(birthPrompt)], { min: 1, maskLog: true, post: true }),
  [...k.files('reg_to_registration'), ...k.files('reg_questions_notice')])
  if ('reply' in bdStage) return bdStage.reply
  const bd = checkRegistrantBirth(bdStage.value, idStage.value, ben)
  if (bd === 'mismatch') {
    console.log(`${LOG} callId=${callId} ben=${ben.id} birth mismatch (attempt ${bdStage.attempt + 1})`)
    return bdStage.retry('reg_birth_no_match')
  }
  if (bd === 'unknown') console.log(`${LOG} callId=${callId} ben=${ben.id} no stored birth date — skipped`)

  // ── 3. מספר הטלפון המעודכן במערכת ──
  const phStage = stage(k, REG_VARS.phone, (name, lead) =>
    askDigits(name, 10, [...lead, ...k.files('reg_ask_phone')], { min: 1, maskLog: true, post: true }))
  if ('reply' in phStage) return phStage.reply
  if (!phoneMatches(phStage.value, ben)) {
    console.log(`${LOG} callId=${callId} ben=${ben.id} phone mismatch (attempt ${phStage.attempt + 1})`)
    return phStage.retry('reg_phone_mismatch')
  }

  const name = readableName(ben)

  // ── 4-5. הצהרות ──
  const lineage = tapped(params[REG_VARS.lineage])
  if (!lineage) {
    return menu(REG_VARS.lineage, ['1', '2'], [...k.files('identify', { name: nameFile(name) }), ...k.files('reg_ask_lineage')], { timeout: 7 })
  }
  if (lineage !== '1') return k.end('reg_declined')
  const need = tapped(params[REG_VARS.need])
  if (!need) return menu(REG_VARS.need, ['1', '2'], k.files('reg_ask_need'), { timeout: 7 })
  if (need !== '1') return k.end('reg_declined')

  const bye = (files: TlFile[]): TlResponse[] => [{ type: 'simpleMessage', files }, hangup()]

  // ── 6. רישום → הודעת סיום וניתוק (בחירת המוקד תיעשה בהמשך, בעדכון נפרד) ──
  {
    const result = await registerToOpenDistribution(ben.id, 'phone', { phone: phStage.value || callerPhone, distribution: dist })
    if (!result.ok) {
      console.error(`${LOG} register failed ben=${ben.id}: ${result.error}`)
      return k.end(result.awaitingFix ? 'awaiting_fix' : result.deepReview ? 'reg_deep_review' : 'failed')
    }
    console.log(`${LOG} registered ben=${ben.id} dist=${dist.id} created=${result.created} approved=${!!result.approved}`)
    if (result.created && result.approved && result.recipientId) {
      // ⚠️ מייל "הבקשה התקבלה", לא מייל האישור עם סכום ושיוך כרטיס: זה נשלח
      // רק כשהצוות מאשר. המייל אינו מעכב את השיחה; כשל נרשם על השורה (notify_error).
      const rid = result.recipientId
      void notifyHolidayReceived(rid)
        .catch(e => console.error(`${LOG} received mail failed rec=${rid}`, e instanceof Error ? e.message : e))
    }
    const rec = await getRecipient(dist.id, ben.id, 'id, approval_status')
    if (!rec) return k.end('failed')
    if (rec.approval_status === 'rejected') return k.end('not_eligible')
    return bye([
      ...(result.approved ? k.files('reg_success_received') : []),
      ...k.files('reg_final_plural'),
    ])
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// מקש 2 — שמיעת הזכאות: ת"ז + תאריך לידה (כמו ברישום), ואז:
//   נרשם ואושר → "נרשמתם ואושרתם" · נרשם וממתין → "ממתין לאישור"
//   לא נרשם, הרישום פתוח → "זכאים להגיש בקשה, להרשמה הקישו 1" (או סיבת החסימה)
//   לא נרשם, הרישום כבר לא פתוח → "זמן הרישום חלף"
// ⚠️ משתנים e_* — נפרדים מהרישום (r_*), כדי שמעבר בין מסלולים לא ידלג על שאלה.
// ─────────────────────────────────────────────────────────────────────────────
export const ELIG_VARS = { id: tries6('e_id'), birth: tries6('e_bd') } as const

export async function phoneEligibility(
  k: RegKit, distId: string, rules: DistRules, registrationOpen: boolean,
): Promise<TlResult> {
  const { callId } = k.ctx
  const idStage = stage(k, ELIG_VARS.id, (name, lead) =>
    askDigits(name, ID_DIGITS, [...lead, ...k.files('reg_ask_id_full')], { min: 1, maskLog: true, post: true }))
  if ('reply' in idStage) return idStage.reply
  const ben = await lookupTyped(idStage.value)
  if (ben === 'invalid') return idStage.retry('id_invalid')
  if (!ben) return idStage.retry('not_found')
  { const rj = rejectedStop(k, ben); if (rj) return rj }
  if (isAwaitingFix(ben)) return k.end('awaiting_fix')

  const birthPrompt = asksParentBirth(ben) ? 'reg_ask_birth_couple' : 'reg_ask_birth'
  const bdStage = stage(k, ELIG_VARS.birth, (name, lead) =>
    askDigits(name, 8, [...lead, ...k.files(birthPrompt)], { min: 1, maskLog: true, post: true }))
  if ('reply' in bdStage) return bdStage.reply
  if (checkRegistrantBirth(bdStage.value, idStage.value, ben) === 'mismatch') return bdStage.retry('reg_birth_no_match')

  const name = readableName(ben)
  const rec = await getRecipient(distId, ben.id, 'id, approval_status')
  console.log(`${LOG} callId=${callId} eligibility ben=${ben.id} registered=${!!rec} open=${registrationOpen}`)
  if (rec) return rec.approval_status === 'approved' ? k.end('elig_already_registered') : k.end('elig_registered_pending', { name: nameFile(name) })
  if (!registrationOpen) return k.end('elig_registration_passed', { name: nameFile(name) })
  if (!memberCanRegister(ben)) return k.end('not_eligible')
  if (blockedByDeepReview(rules, ben.eligibility_status)) return k.end('reg_deep_review')
  return k.end('elig_can_apply', { name: nameFile(name) })
}

// ─────────────────────────────────────────────────────────────────────────────
// מקש 3 — שמיעת המוקד שנבחר: שם המוקד, ואם הימים והשעות פורסמו — גם הם;
// אחרת "עדכון מדויק על מועד החלוקה במוקד יימסר בהמשך".
// ─────────────────────────────────────────────────────────────────────────────
export const CENTER_HEAR_VARS = tries6('h_id')

/**
 * onNoCenter — מי שרשום ועוד לא בחר מוקד: במקום "טרם נבחר מוקד" וניתוק, עוברים
 * ישר לבחירה (lead = "עדיין לא בחרתם מוקד, הינכם מועברים לבחור מוקד").
 * 🔴 חסר-מצב: בכל פנייה של שלבי הבחירה עוברים כאן שוב (h_id כבר הוקש), ולכן
 * הזיהוי לא נשאל פעמיים.
 */
export async function phoneHearCenter(
  k: RegKit, distId: string, rules: DistRules,
  onNoCenter?: (ben: Registrant, lead: TlFile[]) => Promise<TlResult>,
): Promise<TlResult> {
  const idStage = stage(k, CENTER_HEAR_VARS, (name, lead) =>
    askDigits(name, ID_DIGITS, [...lead, ...k.files('reg_ask_id_full')], { min: 1, maskLog: true, post: true }))
  if ('reply' in idStage) return idStage.reply
  const ben = await lookupTyped(idStage.value)
  if (ben === 'invalid') return idStage.retry('id_invalid')
  if (!ben) return idStage.retry('not_found')
  { const rj = rejectedStop(k, ben); if (rj) return rj }
  if (isAwaitingFix(ben)) return k.end('awaiting_fix')
  const rec = await getRecipient(distId, ben.id, 'id, center_id')
  if (!rec) return k.end('phase_not_registered')
  if (!rec.center_id) return onNoCenter ? await onNoCenter(ben, k.files('center_none_redirect')) : k.end('center_none')
  return await hearChosenCenter(k, rec.center_id, rules)
}

async function hearChosenCenter(k: RegKit, centerId: string, rules: DistRules): Promise<TlResult> {
  const c = await getSpokenCenter(centerId)
  const files: TlFile[] = rules.hoursPublished
    ? [...k.files('center_yours'), ...say(spokenCenterDetails(c) || spokenCenterName(c))]
    : [...k.files('center_yours'), ...say(spokenCenterName(c)), ...k.files('center_update_later')]
  return [{ type: 'simpleMessage', files }, hangup()]
}

// ─────────────────────────────────────────────────────────────────────────────
// בחירת מוקד (מקש 1 בשלב "הרישום נסגר"): ת"ז → בדיקה ראשונית → בחירת המוקד.
// הבדיקה הראשונית: נרשם לחלוקה, והכרטסת בסטטוס "ממתין" (לא בבדיקה מעמיקה).
// מי שכבר בחר מוקד שומע איזה מוקד בחר. הבחירה עצמה (אזור, עיר, אישור) ב-onPick.
// ─────────────────────────────────────────────────────────────────────────────
export const CENTER_PICK_VARS = tries6('p_id')

/** סטטוסי כרטסת שרשאים לבחור מוקד בטלפון (ממתין, מאושר, ממתין למסמכים, בדיקה מעמיקה — 14.12). */
const PICK_CENTER_STATUSES = ['pending', 'approved', 'docs_pending', 'deep_review']

export async function phonePickCenter(
  k: RegKit, distId: string, rules: DistRules,
  onPick: (ben: Registrant) => Promise<TlResult>,
): Promise<TlResult> {
  const idStage = stage(k, CENTER_PICK_VARS, (name, lead) =>
    askDigits(name, ID_DIGITS, [...lead, ...k.files('centers_ask_id')], { min: 1, maskLog: true, post: true }))
  if ('reply' in idStage) return idStage.reply
  const ben = await lookupTyped(idStage.value)
  if (ben === 'invalid') return idStage.retry('id_invalid')
  if (!ben) return idStage.retry('not_found')
  { const rj = rejectedStop(k, ben); if (rj) return rj }
  if (isAwaitingFix(ben)) return k.end('awaiting_fix')
  const rec = await getRecipient(distId, ben.id, 'id, center_id')
  if (!rec) {
    console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} pick center refused: not registered to distribution`)
    return k.end('phase_not_registered')
  }
  // 🔓 14.12 (שלמה): בדיקה מעמיקה כבר לא נחסמת בבחירת מוקד — בלי מוקד אי אפשר לשייך כרטיס.
  if (rec.center_id) return await hearChosenCenter(k, rec.center_id, rules)
  if (!PICK_CENTER_STATUSES.includes(ben.eligibility_status ?? '') || !memberCanRegister(ben)) {
    console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} pick center refused: status=${ben.eligibility_status}`)
    return k.end('centers_not_pending')
  }
  return await onPick(ben)
}

// ─────────────────────────────────────────────────────────────────────────────
// שובר בפקס (מקש 5): ת"ז → תאריך לידה תואם (של הבעל או של האשה) → בדיקת רישום
// ומוקד (עם הסיבה אם חסר) → "שלום משפחת …" → מספר פקס (כל מספר) → השובר נשלח
// מחשבון הפקס של טכנוליין.
// 🔴 תאריך הלידה הוא האימות: בלעדיו כל מי שיודע ת"ז היה מקבל שובר של משפחה אחרת.
// 🔴 מגבלות ליום (לפי שעון ישראל): עד 5 כשלונות לכל ת"ז, ושובר אחד לכל משפחה.
// ⚠️ המונים נשמרים ב-app_settings (לא בזיכרון): השלוחה חסרת-מצב ורצה על כמה
// אינסטנסים. מפתח כשל כולל callId וסוג כשל, כדי שהשמעה חוזרת של אותה פנייה
// לא תספור פעמיים.
// ─────────────────────────────────────────────────────────────────────────────
export const FAX_VARS = { id: tries6('f_id'), birth: tries6('f_bd'), fax: tries6('f_fx') } as const
export const FAX_MAX_FAILS_PER_DAY = 5

const israelDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
/** ת"ז מוסתרת ללוג: שלוש ספרות אחרונות בלבד. */
const maskedId = (id: string) => `***${id.slice(-3)}`

/** מספר פקס בארץ: 9 או 10 ספרות שמתחילות ב-0. */
export const validFaxNumber = (n: string) => /^0\d{8,9}$/.test(n)

export async function phoneFaxVoucher(k: RegKit, distId: string): Promise<TlResult> {
  const { callId } = k.ctx
  const idStage = stage(k, FAX_VARS.id, (name, lead) =>
    askDigits(name, ID_DIGITS, [...lead, ...k.files('reg_ask_id_full')], { min: 1, maskLog: true, post: true }))
  if ('reply' in idStage) return idStage.reply

  const db = getServiceClient()
  if (!db) return k.end('fax_failed')
  const day = israelDay()
  const idKey = digitsOnly(idStage.value).replace(/^0+/, '')
  const masked = maskedId(idKey)
  const failPrefix = `fax_fail:${idKey}:${day}:`
  const countFails = async () => {
    const { count } = await db.from('app_settings').select('key', { count: 'exact', head: true }).like('key', `${failPrefix}%`)
    return count ?? 0
  }
  /** כשל שנספר לת"ז הזו. אם הגענו למכסה — חסימה מיידית, אחרת ניסיון חוזר רגיל. */
  const fail = async (event: string, why: string, retry: () => TlResult): Promise<TlResult> => {
    const now = new Date().toISOString()
    await db.from('app_settings').insert({ key: `${failPrefix}${callId || 'nocall'}:${event}`, value: now, updated_at: now })
    const n = await countFails()
    console.log(`${LOG} callId=${callId} fax id=${masked} fail=${why} today=${n}`)
    return n >= FAX_MAX_FAILS_PER_DAY ? k.end('fax_blocked') : retry()
  }

  if (await countFails() >= FAX_MAX_FAILS_PER_DAY) {
    console.log(`${LOG} callId=${callId} fax id=${masked} blocked`)
    return k.end('fax_blocked')
  }

  const ben = await lookupTyped(idStage.value)
  if (ben === 'invalid') return idStage.retry('id_invalid')
  if (!ben) return fail(`id${idStage.attempt}`, 'id not found', () => idStage.retry('fax_not_found'))
  { const rj = rejectedStop(k, ben); if (rj) return rj }
  if (isAwaitingFix(ben)) return k.end('awaiting_fix')

  // 🔴 06.12: לא רשום (או לא אושר) לחלוקה — נאמר מיד אחרי הת"ז, לפני תאריך הלידה.
  const early = await getRecipient(distId, ben.id, 'id, center_id, approval_status')
  if (!early || early.approval_status !== 'approved') {
    console.log(`${LOG} callId=${callId} ben=${ben.id} fax: not registered/approved (${early?.approval_status ?? 'none'})`)
    return k.end('fax_not_registered')
  }

  // ── תאריך לידה: נשואים — של הבעל או של האשה; אחרים — של בעל הת"ז ──
  const birthPrompt = asksParentBirth(ben) ? 'reg_ask_birth_couple' : 'reg_ask_birth'
  const bdStage = stage(k, FAX_VARS.birth, (name, lead) =>
    askDigits(name, 8, [...lead, ...k.files(birthPrompt)], { min: 1, maskLog: true, post: true }))
  if ('reply' in bdStage) return bdStage.reply
  const bd = checkRegistrantBirth(bdStage.value, idStage.value, ben)
  // ⚠️ בלי תאריך שמור אין אימות, והת"ז לבדה אינה מספיקה לשלוח שובר של משפחה.
  if (bd === 'unknown') {
    console.log(`${LOG} callId=${callId} ben=${ben.id} fax: no stored birth date`)
    return k.end('fax_birth_unknown')
  }
  if (bd === 'mismatch') return fail(`bd${bdStage.attempt}`, 'birth mismatch', () => bdStage.retry('fax_birth_mismatch'))

  // ── רשום ובחר מוקד? אם לא — אומרים למה, לפני שמבקשים מספר פקס ──
  const rec = await getRecipient(distId, ben.id, 'id, center_id, approval_status')
  if (!rec || rec.approval_status === 'rejected') {
    console.log(`${LOG} callId=${callId} ben=${ben.id} fax: not registered`)
    return k.end('fax_not_registered')
  }
  if (!rec.center_id) {
    console.log(`${LOG} callId=${callId} ben=${ben.id} fax: no center`)
    return k.end('fax_no_center')
  }

  // ── שובר אחד לכל משפחה ביום ──
  // ⚠️ הערך הוא callId: המרכזיה עלולה לשלוח את אותה פנייה פעמיים, ואז זו אותה
  // שיחה ששלחה כבר ("נשלח"), לא שיחה אחרת ("כבר נשלח היום").
  const dayKey = `holiday_fax_day:${ben.id}:${day}`
  const owner = callId || 'nocall'
  const { data: prior } = await db.from('app_settings').select('key, value').eq('key', dayKey).maybeSingle()
  if (prior) {
    const same = (prior as { value?: string }).value === owner
    console.log(`${LOG} callId=${callId} ben=${ben.id} fax already sent today (same call: ${same})`)
    return k.end(same ? 'fax_sent' : 'fax_already_today')
  }

  const fxStage = stage(k, FAX_VARS.fax, (name, lead) =>
    askDigits(name, 10, [...lead, ...k.files('fax_ask_number')], { min: 1, post: true }),
  // 06.12: בלי fax_warning כאן — ההמלצה להוריד מהמייל נאמרת בסוף (fax_queued).
  k.files('fax_greeting', { name: nameFile(readableName(ben)) }))
  if ('reply' in fxStage) return fxStage.reply
  if (!validFaxNumber(fxStage.value)) return fail(`fx${fxStage.attempt}`, 'invalid fax number', () => fxStage.retry('fax_invalid_number'))

  const v = await holidayVoucherFor(db, distId, ben.id, { fax: true })
  if (!v.ok) return k.end(v.reason === 'no_center' ? 'fax_no_center' : 'fax_not_registered')

  // הבקשה נשמרת לטיפול המשרד כשהפקס לא נשלח (כשל, או מתג "רישום בקשה בלבד").
  // ת"ז לא נשמרת: רק שלוש ספרות אחרונות.
  const queueRequest = async (reason: 'register_only' | 'send_failed'): Promise<TlResult> => {
    const saved = await saveFaxRequest(db, {
      distributionId: distId, beneficiaryId: ben.id, recipientId: v.recipientId, familyName: v.familyName,
      idLast3: idKey.slice(-3), fax: fxStage.value, center: v.centerLabel, reason,
    })
    console.log(`${LOG} callId=${callId} ben=${ben.id} fax request ${saved ? 'saved' : 'SAVE FAILED'} reason=${reason}`)
    return k.end(saved ? 'fax_queued' : 'fax_failed')
  }
  if (await getFaxMode(db, distId) === 'register') return queueRequest('register_only')

  // ⚠️ insert ולא upsert: ההתנגשות על המפתח היא הנעילה עצמה (גם מול שתי שיחות במקביל).
  const now = new Date().toISOString()
  const { error } = await db.from('app_settings').insert({ key: dayKey, value: owner, updated_at: now })
  if (error) {
    console.log(`${LOG} callId=${callId} ben=${ben.id} fax lock lost`)
    return k.end('fax_already_today')
  }
  const res = await sendFax({
    to: fxStage.value, pdfBase64: Buffer.from(v.pdf).toString('base64'), fileName: 'voucher.pdf', ref: v.recipientId,
  })
  if (!res.ok) {
    console.error(`${LOG} callId=${callId} ben=${ben.id} fax failed: ${res.code ?? res.error}`)
    await db.from('app_settings').delete().eq('key', dayKey)
    return queueRequest('send_failed')
  }
  // MyFax מחזיר קוד מעקב: נרשם ברשימת המשרד כ"בשליחה", ואם המסירה תיכשל (תפוס/מספר שגוי)
  // הבקשה תחזור לממתינים — במקום שהמשפחה פשוט לא תקבל כלום.
  const faxCode = typeof res.data.faxCode === 'string' ? res.data.faxCode : ''
  if (faxCode) {
    await saveFaxRequest(db, {
      distributionId: distId, beneficiaryId: ben.id, recipientId: v.recipientId, familyName: v.familyName,
      idLast3: idKey.slice(-3), fax: fxStage.value, center: v.centerLabel, reason: 'phone_sent',
    }, faxCode).catch(() => false)
  }
  console.log(`${LOG} callId=${callId} ben=${ben.id} fax queued${faxCode ? ` code=${faxCode}` : ''}`)
  return k.end('fax_sent')
}
