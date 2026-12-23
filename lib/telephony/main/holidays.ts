// שלוחת החגים: תפריט → זכאות (1) · המוקד שנבחר (2) · חיבור כרטיס בנדרים (3) · בחירת מוקד (4, לא מוכרז).
// טיימאאוט בתפריט = מסלול הרישום לחלוקה הפתוחה (כמו במרכזיה).
// חסר-מצב: השלב נקבע לפי הערכים שחזרו מהמרכזיה (ה-REQUEST מצטבר לאורך השיחה).
//
// ⚠️ שם משתנה חדש לכל ניסיון (collect_id, collect_id2...) — אותם שמות כמו במרכזיה,
// כך שהלוגיקה, ההודעות והנוסחים זהים לחלוטין בשתי המרכזיות.
//
// הלוגיקה זהה לשלוחה הקודמת, שהוסרה.
// ההודעות נערכות באותו מסך ניהול (getHolidayMessages). בשלב זה TTS בלבד — הקלטות בהמשך.
import { isAwaitingFix } from '@/lib/awaitingFix'
import { getHolidayMessages, type HolidayMessages } from '@/lib/holidayPhoneMessages'
import { ACTIVATION_MESSAGES, cardActivationEnabled, matchFamilyByPhoneAndId } from '@/lib/holidayCardActivation'
import { getOpenDistribution, getLiveDistribution, isRegistrationDeadlinePassed, registerToOpenDistribution, testDistributionFor, type LiveDistribution } from '@/lib/holidayDistributions'
import { linkHolidayCard } from '@/lib/holidayCards'
import { resolveCardFamily } from '@/lib/cardIdentity'
import { digitsOnly } from '@/lib/idLookup'
import { recipientDeadlineState, formatCountdown, centersClosedForAll } from '@/lib/centerDeadline'
import { pickupPhaseOf } from '@/lib/centerPickupPhase'
import { pickupClosedMessageKey } from '@/lib/holidayPickupClosedMessage'
import { centerStatusKey } from '@/lib/holidayCenterStatusMessage'
import { assignedCenterVars, spokenCenterDetails } from '@/lib/holidayCenterSpeech'
import { spokenEmailHint } from '@/lib/spokenEmail'
import { centerLabel } from '@/lib/holidayCenterPick'
import { CENTER_VARS, buildChoiceList, nextCenterStep } from '@/lib/holidayCenterIvr'
import { CENTER_ITEM_DEFAULT, CITY_ITEM_DEFAULT, fillItem } from '@/lib/holidayCityMenu'
import { getDistRules, isTestCaller, type DistRules } from '@/lib/holidayDistRules'
import { asksParentBirth } from '@/lib/holidayPhoneRegistrationRules'
import { spokenCenterName } from '@/lib/holidayCenterSpeech'
import { phoneRegistration, phoneEligibility, phoneHearCenter, phonePickCenter, phoneFaxVoucher, rejectedStop } from './holidayRegistration'
import { callerEntryGate, manualRejectMessage } from './rejectionGate'
import { askDigits, digits, fill, hangup, menu, say } from '../modules'
import { nameFile } from '../voiceFiles'
import type { TlContext, TlFile, TlResponse, TlResult } from '../types'
import {
  centerCapacities, centerNotice, centerOpening, isCenterPostponed, clearFailedCard, findMemberById, findMemberByPassportDigits, findMembersByPhone, getCenter,
  getRecipient, getSpokenCenter, getVoucherEmail, sendVoucherToRegisteredEmail, latestDistribution, loadCard, memberCanRegister, openCenters,
  pickupEverStarted, readableName, saveCenterChoice, type Member, type SpokenCenter,
} from './holidaysData'

const MENU_VAR = 'menu_pick'
const ID_DIGITS = 9
const ID_VARS = ['collect_id', 'collect_id2', 'collect_id3']
const CONFIRM_VARS = ['collect_confirm', 'collect_confirm2', 'collect_confirm3']
const ELIG_ID_VARS = ['elg_id', 'elg_id2', 'elg_id3']
const CENTER_ID_VARS = ['ctr_id', 'ctr_id2', 'ctr_id3']
// שישה שמות לשלושה ניסיונות אמיתיים: סולמית שנשארה (SKIP) תופסת שם משתנה — ראו keyedTries.
const CARD_PICK_ID_VARS = ['crd_pick', 'crd_pick2', 'crd_pick3', 'crd_pick4', 'crd_pick5', 'crd_pick6']
const CARD_VARS = ['crd_num', 'crd_num2', 'crd_num3', 'crd_num4', 'crd_num5', 'crd_num6']
const CARD_CONFIRM_VARS = ['crd_ok', 'crd_ok2', 'crd_ok3', 'crd_ok4', 'crd_ok5', 'crd_ok6']
const CARD_MIN_DIGITS = 8
const CARD_MAX_DIGITS = 20

const LOG = '[telephony:main/holidays]'

let _msgCache: { at: number; data: HolidayMessages } | null = null
async function messages(): Promise<HolidayMessages> {
  if (_msgCache && Date.now() - _msgCache.at < 60_000) return _msgCache.data
  const data = await getHolidayMessages()
  _msgCache = { at: Date.now(), data }
  return data
}

// מרכזיה עלולה לשלוח את אותה פנייה פעמיים. שיוך וטעינה מתבצעים פעם אחת לכל שיחה+כרטיס.
const _linkDedup = new Map<string, { at: number; body: TlResult }>()
const LINK_DEDUP_MS = 90_000

const last4 = (card: string) => (card ? '****' + card.slice(-4) : '')
const tapped = (v: unknown) => String(v ?? '').trim()

/** הניסיון האחרון שבו הוקש ערך (אינדקס), או -1 אם עוד לא. */
function lastAttempt(params: Record<string, string>, vars: string[]): number {
  for (let i = vars.length - 1; i >= 0; i--) if (tapped(params[vars[i]])) return i
  return -1
}

const MAX_REAL_TRIES = 3
/**
 * 🔴 23.12: ת"ז נקלטת מיד בספרה התשיעית, והסולמית שהמתקשר מקיש אחריה מגיעה לשאלה הבאה
 * כ-SKIP תוך כחצי שנייה. זו לא תשובה: leftover ⇒ שואלים שוב, בלי "שגוי" ובלי לשרוף ניסיון.
 */
function keyedTries(params: Record<string, string>, vars: string[]) {
  const attempt = lastAttempt(params, vars)
  const real = vars.slice(0, attempt + 1).filter(v => tapped(params[v]) && tapped(params[v]) !== 'SKIP').length
  const canAsk = attempt + 1 < vars.length
  return {
    attempt,
    first: real === 0,
    leftover: attempt >= 0 && canAsk && tapped(params[vars[attempt]]) === 'SKIP',
    hasNext: canAsk && real < MAX_REAL_TRIES,
  }
}

type Vars = Record<string, string | TlFile>
type Kit = {
  ctx: TlContext
  files: (key: string, vars?: Vars) => TlFile[]
  raw: (key: string) => string | undefined
  end: (key: string, vars?: Vars) => TlResponse[]
  askId: (name: string, lead: TlFile[]) => TlResponse
}

function kit(ctx: TlContext, M: HolidayMessages): Kit {
  const files = (key: string, vars?: Vars) => fill(M[key]?.text ?? '', vars)
  return {
    ctx, files, raw: key => M[key]?.text,
    end: (key, vars) => [{ type: 'simpleMessage', files: files(key, vars) }, hangup()],
    askId: (name, lead) => askDigits(name, ID_DIGITS, [...lead, ...files('ask_id')], { min: 1, maskLog: true, post: true }),
  }
}

/** האם כל המספרים באותו אורך — אז ההקשה נקלטת מיד אחרי הספרה האחרונה. */
const sameLength = (numbers: number[]) => new Set(numbers.map(n => String(n).length)).size === 1

/**
 * בחירה מרשימת מספרים: ספרה אחת → תפריט עם מקשים מותרים.
 * 🔴 מספרים באורך אחיד (10–27) → בדיוק כמה ספרות, בלי המתנה. אורכים מעורבים
 * (מספר קבוע 3 לצד 12) → עד האורך המרבי, והמתקשר מסיים בסולמית.
 */
function choose(name: string, numbers: number[], files: TlFile[]): TlResponse {
  if (numbers.every(n => n >= 1 && n <= 9)) return menu(name, numbers.map(String), files)
  const max = Math.max(...numbers.map(n => String(n).length))
  return askDigits(name, max, files, { min: sameLength(numbers) ? max : 1 })
}

export async function holidays(ctx: TlContext): Promise<TlResult> {
  const M = await messages()
  const k = kit(ctx, cardActivationEnabled() ? { ...ACTIVATION_MESSAGES, ...M } : M)
  try {
    // 🔴 חלוקה שמוגדרת "רישום בטלפון בלבד": מקש 5 (וגם 4 והטיימאאוט) עוברים
    // למסלול הרישום המלא: ת"ז, תאריך לידה, טלפון, הצהרות, ומשם לבחירת מוקד.
    // 🧪 כשהרישום סגור — מספר ניסיון (מוגדר בפאנל החלוקה) מקבל את החלוקה כאילו פתוחה.
    // 🔴 חלוקה שמנוהלת בשלבים (חנוכה תשפ"ז ואילך): הקו עושה דבר אחד בכל שלב,
    // בלי תפריט. ראו lib/holidayDistRules.ts DistPhase.
    const live = await getLiveDistribution()
    const liveRules = live ? await getDistRules(live.id) : null
    if (live && liveRules?.phase) return await phasedLine(k, live, liveRules)

    const open = await getOpenDistribution()
    const regDist = open ? (open.phone_only ? open : null) : await testDistributionFor(ctx.phone)
    const choice = tapped(ctx.params[MENU_VAR])

    // 🔴 תפריט נפרד ונקי לחלוקת "טלפון בלבד" — לא מערבבים את תפריט תשרי
    // (שיוך כרטיס, הודעות פתיחת מוקדים) עם הרישום. 1 רישום · 2 זכאות · 3 המוקד שלי.
    if (regDist) {
      if (!choice) {
        const distName = `${regDist.name}${regDist.year ? ` ${regDist.year}` : ''}`
        return menu(MENU_VAR, ['1', '2', '3'], k.files('reg_main_menu', { distribution: distName }), { timeout: 7 })
      }
      console.log(`${LOG} callId=${ctx.callId} route=${choice} (phone-only${open ? '' : ' TEST'})`)
      if (choice === '2') return await eligibility(k)
      if (choice === '3') return await centers(k, 'hear')
      return await phoneRegistration(k, regDist)
    }

    if (!choice) return menu(MENU_VAR, ['1', '2', '3', '4'], k.files('main_menu'))
    console.log(`${LOG} callId=${ctx.callId} route=${choice}`)
    if (choice === '1') return await eligibility(k)
    if (choice === '2') return await centers(k, 'hear')
    if (choice === '3') return await cardRoute(k)
    if (choice === '4') return await centers(k, 'pick')
    return await registration(k)
  } catch (e) {
    console.error(`${LOG} callId=${ctx.callId} error`, e instanceof Error ? e.message : e)
    return k.end('failed')
  }
}

/**
 * זיהוי לפי ת"ז שהוקשה, עד 3 ניסיונות. מחזיר את המשפחה, או תשובה למרכזיה (בקשה חוזרת/סיום).
 * ⚠️ ניסיון שגוי מבקש שוב בשם המשתנה הבא — ערך ישן לא נדרס ולא "מדלג" על שלב.
 */
async function identifyById(k: Kit, vars: string[], promptKey?: string): Promise<{ ben: Member; attempt: number } | { reply: TlResult }> {
  // promptKey — נוסח בקשת הת"ז של המסלול (ברירת מחדל: ask_id של הרישום).
  const askId = (name: string, lead: TlFile[]) => promptKey
    ? askDigits(name, ID_DIGITS, [...lead, ...k.files(promptKey)], { min: 1, maskLog: true, post: true })
    : k.askId(name, lead)
  const attempt = lastAttempt(k.ctx.params, vars)
  if (attempt < 0) return { reply: askId(vars[0], []) }
  const typed = digitsOnly(k.ctx.params[vars[attempt]])
  const hasNext = attempt + 1 < vars.length
  const retry = (key: string) => ({ reply: hasNext ? askId(vars[attempt + 1], k.files(key)) : k.end(key) })
  // לא 9 ספרות — אולי הספרות בלבד של דרכון עם אותיות; 9 ספרות שלא נמצאו — גם.
  const ben = (typed.length === ID_DIGITS ? await findMemberById(typed) : null) ?? await findMemberByPassportDigits(typed)
  if (!ben && typed.length !== ID_DIGITS) return retry('id_invalid')
  if (!ben) {
    console.log(`${LOG} callId=${k.ctx.callId} id not found (attempt ${attempt + 1})`)
    return retry('not_found')
  }
  // 🔴 02.12: "נדחה" בצאצאים — אין גישה לשלוחה. 🔴 16.12: רק נדחה ידנית; נדחה אוטומטית עובר.
  const rj = rejectedStop(k, ben)
  if (rj) return { reply: rj }
  // 🔴 06.12 (שלמה): נשלח בירור ולא טופל ⇒ "ממתין לתיקון", אין שום הגשה.
  if (isAwaitingFix(ben)) {
    console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} blocked: awaiting fix`)
    return { reply: k.end('awaiting_fix') }
  }
  return { ben, attempt }
}

// ── טיימאאוט בתפריט: רישום לחלוקה הפתוחה ──
async function registration(k: Kit): Promise<TlResult> {
  const dist = await getOpenDistribution()
  if (!dist) return k.end('closed')
  const id = await identifyById(k, ID_VARS)
  if ('reply' in id) return id.reply
  const { ben, attempt } = id
  if (!memberCanRegister(ben)) return k.end('not_eligible')

  const name = readableName(ben)
  const distName = `${dist.name}${dist.year ? ` ${dist.year}` : ''}`
  if (await getRecipient(dist.id, ben.id, 'id')) return k.end('already', { name, distribution: distName })

  const confirmed = tapped(k.ctx.params[CONFIRM_VARS[attempt]])
  if (!confirmed) {
    return menu(CONFIRM_VARS[attempt], ['1'], [...k.files('identify', { name: nameFile(name) }), ...k.files('ask_confirm', { distribution: distName })])
  }
  if (confirmed !== '1') return k.end('cancelled')

  const result = await registerToOpenDistribution(ben.id, 'phone', { phone: k.ctx.phone })
  if (!result.ok) {
    console.error(`${LOG} register failed`, result.error)
    return k.end('failed')
  }
  console.log(`${LOG} registered ben=${ben.id} dist=${dist.id} created=${result.created}`)
  return k.end(result.created ? 'success' : 'already', { name, distribution: distName })
}

// ── מקש 1: בדיקת זכאות ──
async function eligibility(k: Kit): Promise<TlResult> {
  const id = await identifyById(k, ELIG_ID_VARS)
  if ('reply' in id) return id.reply
  const dist = await latestDistribution<{ id: string }>('id')
  if (!dist) return k.end('not_registered_dist')
  const rec = await getRecipient(dist.id, id.ben.id, 'approval_status')
  if (!rec) return k.end('not_registered_dist')
  return k.end(rec.approval_status === 'approved' ? 'eligible_yes' : 'eligible_pending')
}

// ── מקש 3: חיבור כרטיס — זיהוי לפי מספר המתקשר, שיוך בנדרים וטעינה ──
type CardDist = { id: string; amount_per_family: number | null; card_expiry: string | null; test_mode: boolean | null; pickup_open: boolean | null }

async function cardRoute(k: Kit): Promise<TlResult> {
  const { params, callId, phone } = k.ctx
  const dist = await latestDistribution<CardDist>('id, amount_per_family, card_expiry, test_mode, pickup_open')
  if (!dist) return k.end('closed')
  if (!dist.pickup_open) {
    const everStarted = await pickupEverStarted(dist.id)
    return k.end(pickupClosedMessageKey({ pickupOpen: false, everStarted }) ?? 'card_pickup_closed')
  }

  // זיהוי לפי מספר המתקשר; כמה משפחות על אותו מספר → בחירה לפי ת"ז.
  const candidates = await findMembersByPhone(phone)
  const pick = keyedTries(params, CARD_PICK_ID_VARS)
  const pickAttempt = pick.attempt
  const typedPick = pickAttempt >= 0 ? digitsOnly(params[CARD_PICK_ID_VARS[pickAttempt]]) : ''
  const resolved = resolveCardFamily(candidates.map(c => ({ id: c.id, id_number: c.id_number })), typedPick)
  const askPick = (name: string, lead: TlFile[]) =>
    askDigits(name, ID_DIGITS, [...lead, ...k.files('card_ask_id_multi')], { min: 1, maskLog: true, post: true })
  if (!resolved.ok) {
    if (resolved.reason === 'phone_unknown') {
      console.log(`${LOG} callId=${callId} card: phone not registered`)
      return k.end('card_phone_unknown')
    }
    if (pick.leftover) return askPick(CARD_PICK_ID_VARS[pickAttempt + 1], pick.first ? [] : k.files('card_id_not_on_phone'))
    if (resolved.reason === 'need_id_choice' && pickAttempt < 0) return askPick(CARD_PICK_ID_VARS[0], [])
    return pick.hasNext
      ? askPick(CARD_PICK_ID_VARS[pickAttempt + 1], k.files('card_id_not_on_phone'))
      : k.end('card_id_not_on_phone')
  }
  const ben = candidates.find(c => c.id === resolved.familyId)
  if (!ben) return k.end('failed')
  return await cardForMember(k, dist, ben, k.files('identify', { name: nameFile(readableName(ben)) }))
}

/** שיוך כרטיס וטעינה למשפחה שכבר זוהתה (בטלפון או בת"ז). */
async function cardForMember(k: Kit, dist: CardDist, ben: Member, firstLead: TlFile[]): Promise<TlResult> {
  const { params, callId } = k.ctx
  // כל סיום אחרי זיהוי הת"ז נרשם בלוג עם הסיבה, כדי שאפשר יהיה לדעת למה שיחה הסתיימה.
  const stop = (key: string) => {
    console.log(`${LOG} callId=${callId} card: stop ${key}`)
    return k.end(key)
  }
  const rec = await getRecipient(dist.id, ben.id, 'id, center_id, approval_status, card_number, load_status')
  if (!rec) return stop('not_found')
  // 🔴 06.12 (שלמה): מצב הכרטסת גובר על שורת החלוקה — מי שנדחה לא משייך כרטיס, גם אם קיבל שובר.
  // 🔓 14.12 (שלמה): משפחה בבדיקה מעמיקה כן משייכת וטוענת בחנוכה — נשארת בבדיקה מעמיקה.
  // 🔴 16.12 (שלמה): נדחה אוטומטית (סדר הדורות) כן משייך — את ההודעה לעדכן שמע בכניסה לקו.
  { const rj = rejectedStop(k, ben); if (rj) return rj }
  if (isAwaitingFix(ben)) return stop('awaiting_fix')
  if (rec.approval_status !== 'approved') return stop('pending_approval')
  if (!rec.center_id) return stop('card_no_center')
  if (await isCenterPostponed(dist.id, rec.center_id)) return stop('center_postponed')
  // מוקד שטרם החל לחלק חוסם; מוקד שסיים — לא (מי שמחזיק כרטיס כבר היה שם).
  if (pickupPhaseOf(await centerOpening(dist.id, rec.center_id)) === 'not_started') return stop('card_center_not_open')
  // כרטיס שכבר חובר — לא מחליפים (כסף שנטען היה נשאר על כרטיס שאיש אינו מחזיק).
  if (rec.card_number) return stop('card_already')

  const askCard = (name: string, lead: TlFile[]) =>
    askDigits(name, CARD_MAX_DIGITS, [...lead, ...k.files('card_ask')], { min: 1, maskLog: true, post: true })
  const tries = keyedTries(params, CARD_VARS)
  const cAttempt = tries.attempt
  if (cAttempt < 0) return askCard(CARD_VARS[0], firstLead)

  if (tries.leftover) return askCard(CARD_VARS[cAttempt + 1], tries.first ? firstLead : k.files('card_invalid'))

  const card = digitsOnly(params[CARD_VARS[cAttempt]])
  const hasNext = tries.hasNext
  if (card.length < CARD_MIN_DIGITS) {
    return hasNext ? askCard(CARD_VARS[cAttempt + 1], k.files('card_invalid')) : k.end('card_invalid')
  }
  const confirm = tapped(params[CARD_CONFIRM_VARS[cAttempt]])
  if (!confirm) return menu(CARD_CONFIRM_VARS[cAttempt], ['1', '2'], k.files('card_readback', { card: digits(card) }), { times: 2, timeout: 7 })
  if (confirm === '2') return hasNext ? askCard(CARD_VARS[cAttempt + 1], []) : k.end('card_invalid')
  if (confirm !== '1') return k.end('cancelled')

  const key = callId ? `${callId}:${card}` : ''
  const now = Date.now()
  for (const [kk, v] of _linkDedup) if (now - v.at > LINK_DEDUP_MS) _linkDedup.delete(kk)
  const cached = key ? _linkDedup.get(key) : undefined
  if (cached) return cached.body
  const body = await linkAndLoad(k, dist, ben, rec, card)
  if (key) _linkDedup.set(key, { at: Date.now(), body })
  return body
}

async function linkAndLoad(
  k: Kit, dist: CardDist, ben: Member, rec: { id: string; load_status?: string | null }, card: string,
): Promise<TlResult> {
  const amount = Number(dist.amount_per_family ?? 0)
  if (!amount) {
    console.error(`${LOG} no amount for distribution ${dist.id}`)
    return k.end('card_failed', { reason: 'לא הוגדר סכום לחלוקה' })
  }
  const link = await linkHolidayCard(ben.id, card, { phone: k.ctx.phone || null, distributionId: dist.id })
  if (!link.ok) {
    console.error(`${LOG} link failed rec=${rec.id} card=${last4(card)}: ${link.error}`)
    return k.end('card_failed', { reason: link.error ?? '' })
  }
  if (rec.load_status === 'loaded') return k.end('card_success')

  try {
    const summary = await loadCard([{
      recipientId: rec.id, beneficiaryId: ben.id, idNumber: ben.id_number ?? null,
      name: ben.family_name ?? ben.full_name ?? '', spouseIdNumber: ben.spouse_id_number ?? null,
      familyName: ben.family_name ?? null, fullName: ben.full_name ?? null,
      nedarimIdHoliday: ben.nedarim_id_holiday ?? null,
    }], amount, { expiryIso: dist.card_expiry, testMode: !!dist.test_mode })
    // ⚠️ skipped = שיחה/בקשה מקבילה כבר טוענת את השורה. ניקוי הכרטיס כאן
    // היה מוחק את השיוך מתחת לטעינה שרצה.
    const bad = summary.outcomes.find(o => !o.ok && !o.skipped)
    if (bad) {
      // מנקים את מספר הכרטיס: השארתו הייתה חוסמת ניסיון חוזר על כרטיס שלא הוטען.
      await clearFailedCard(rec.id, bad.error ?? 'טעינה נכשלה')
      console.error(`${LOG} load failed rec=${rec.id}: ${bad.error}`)
      return k.end('card_failed', { reason: bad.error ?? '' })
    }
    console.log(`${LOG} card linked and loaded rec=${rec.id} card=${last4(card)}`)
    return k.end('card_success')
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'תקלה'
    await clearFailedCard(rec.id, msg)
    console.error(`${LOG} load threw rec=${rec.id}: ${msg}`)
    return k.end('card_failed', { reason: msg })
  }
}

// ── מקש 2: שמיעת המוקד שנבחר · מקש 4: בחירת מוקד ──
type CentersDist = { id: string; centers_open: boolean | null; centers_deadline: string | null; centers_deadline_extended: string | null }

/** פרטי המוקד להקראה: כתובת ושעות, ואם אין — שם המוקד בלבד. */
const spoken = (s: SpokenCenter | null, fallback: string) => say(spokenCenterDetails(s) || fallback)

const CITY_VARS = [CENTER_VARS.city, 'c_city2', 'c_city3']

/**
 * known — המשפחה כבר זוהתה (מקש 3 בקו השלבים, למי שעוד לא בחר): בלי שאלת ת"ז
 * נוספת, ו-lead מושמע לפני רשימת הערים.
 */
async function centers(k: Kit, mode: 'hear' | 'pick', known?: { ben: Member; lead: TlFile[]; skipApproval?: boolean }): Promise<TlResult> {
  const { params } = k.ctx
  const dist = await latestDistribution<CentersDist>('id, centers_open, centers_deadline, centers_deadline_extended')
  if (!dist) return k.end('centers_closed')
  let ben: Member
  if (known) ben = known.ben
  else {
    const id = await identifyById(k, CENTER_ID_VARS)
    if ('reply' in id) return id.reply
    ben = id.ben
  }
  const lead = known?.lead ?? []
  const rec = await getRecipient(dist.id, ben.id, 'id, center_id, approval_status, load_status, source, deadline_extended')
  if (!rec) return k.end('not_eligible')
  const { centers: list, taken } = await openCenters(dist.id)
  // ⚠️ הימים והשעות מוקראים רק אחרי שהמנהל סימן שפורסמו (כללי החלוקה).
  const rules = await getDistRules(dist.id)
  const spokenWithRules = async (centerId: string, label: string): Promise<TlFile[]> => {
    const c = await getSpokenCenter(centerId)
    if (rules.hoursPublished) return spoken(c, label)
    return [...say(spokenCenterName(c) || label), ...k.files('center_hours_later')]
  }

  if (mode === 'hear') {
    if (!rec.center_id) return k.end('center_none')
    const c = list.find(x => x.id === rec.center_id) ?? (await getCenter(rec.center_id))
    const label = centerLabel(c) ?? ''
    const phase = pickupPhaseOf(await centerOpening(dist.id, rec.center_id))
    if (phase === 'ended') return k.end('card_center_ended')
    if (await isCenterPostponed(dist.id, rec.center_id)) return k.end('center_postponed')
    const readyKey = centerStatusKey({ centerPickupOpen: phase === 'active', loaded: rec.load_status === 'loaded' })
    const details = await spokenWithRules(rec.center_id, label)
    // 🔴 09.12: הודעה דחופה למוקד (צפת) — לפני הפרטים.
    const notice = await centerNotice(dist.id, rec.center_id).catch(() => null)
    return [{ type: 'simpleMessage', files: [...(notice ? say(notice) : []), ...k.files(readyKey), ...details] }, hangup()]
  }

  // לא התקבלה בחירה אחרי כל החזרות בתפריט — מסיימים במקום לחזור על השאלה בלי סוף.
  if ([...Object.values(CENTER_VARS), ...CITY_VARS].some(v => tapped(params[v]) === 'ERROR')) return k.end('cancelled')
  // 🔴 שאלת העיר: כל ניסיון בשם משתנה חדש. ערך ישן ב-REQUEST (למשל SKIP מסולמית
  // שנשארה מהקשת הת"ז) נשלח שוב בכל בקשה, ושאלה חוזרת באותו שם "נתקעת".
  const cityTry = lastAttempt(params, CITY_VARS)
  const cityTapped = cityTry >= 0 ? params[CITY_VARS[cityTry]] : undefined

  const dl = recipientDeadlineState(dist.centers_deadline ?? null, dist.centers_deadline_extended ?? null, rec)
  // skipApproval: בשלב בחירת המוקדים הקריטריון הוא סטטוס "ממתין" של הכרטסת (נבדק לפני), לא אישור הרישום.
  const approved = rec.approval_status === 'approved' || !!known?.skipApproval
  // 🧪 מספר ניסיון של החלוקה עובר גם כששער בחירת המוקדים סגור או שמועד הסגירה חלף (לבדיקות הקו).
  const testCaller = isTestCaller(rules, k.ctx.phone)
  const gateOpen = (!!dist.centers_open && !dl.closed || testCaller) && approved
  const countdown = dl.msLeft !== null && !dl.closed ? k.files('centers_countdown', { left: formatCountdown(dl.msLeft) }) : []

  const step = nextCenterStep({
    centers: list, taken, capacities: await centerCapacities(), currentCenterId: rec.center_id, centersOpen: gateOpen,
    tapped: {
      region: params[CENTER_VARS.region], city: cityTapped,
      center: params[CENTER_VARS.center], confirm: params[CENTER_VARS.confirm],
    },
  })

  switch (step.kind) {
    case 'closed':
      console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} centers gate closed: centers_open=${!!dist.centers_open} deadlineClosed=${dl.closed} approved=${approved} testCaller=${testCaller}`)
      return k.end(!dist.centers_open ? 'centers_closed' : !approved ? 'pending_approval' : 'centers_deadline_over')
    case 'no_centers':
      return k.end('centers_closed')
    case 'already': {
      const details = await spokenWithRules(step.centerId, step.label)
      return [{ type: 'simpleMessage', files: [...k.files('center_already'), ...details] }, hangup()]
    }
    case 'full':
      return k.end('center_full')
    case 'cancelled':
      return k.end('cancelled')
    case 'ask_region':
      return choose(CENTER_VARS.region, step.options.map((_, i) => i + 1), [
        ...lead, ...k.files('centers_intro'), ...countdown, ...k.files('ask_region'), ...say(buildChoiceList(step.options)),
      ])
    case 'ask_city': {
      const retry = cityTry + 1
      if (retry >= CITY_VARS.length) {
        console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} city not recognized after ${CITY_VARS.length} tries`)
        return k.end('cancelled')
      }
      if (retry > 0) console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} city retry=${retry} tapped=${tapped(cityTapped) || 'empty'}`)
      // ניסיון חוזר: ישר לרשימת הערים, בלי הזיהוי וההקדמה.
      const opening = retry > 0
        ? say('לא זוהתה עיר, נא להקיש שוב')
        : [...lead, ...k.files('identify', { name: nameFile(readableName(ben)) }), ...k.files('centers_intro'), ...countdown]
      // המספר הוא של העיר (מתפרסם מראש), ולא מיקום ברשימה — ולכן יכול להיות דו-ספרתי.
      return choose(CITY_VARS[retry], step.options.map(o => o.number), [
        ...opening,
        // כל שורה קטע נפרד: משפט מוקלט לכל עיר (voiceFiles.collectCenterSegments), ולא רשימה מחוברת.
        ...k.files('ask_city_intro'), ...say(...step.options.map(o => fillItem(k.raw('ask_city_item') ?? CITY_ITEM_DEFAULT, { city: o.city, number: o.number }))),
        ...(sameLength(step.options.map(o => o.number)) ? [] : say('ובסיום הקישו סולמית')),
      ])
    }
    case 'ask_center': {
      const tpl = k.raw('ask_center_item') ?? CENTER_ITEM_DEFAULT
      return choose(CENTER_VARS.center, step.options.map((_, i) => i + 1),
        say(...step.options.map((o, i) => fillItem(tpl, { center: o.name, number: i + 1 }))))
    }
    case 'confirm':
      return menu(CENTER_VARS.confirm, ['1', '2'], k.files('center_confirm', { center: step.label }))
    case 'save': {
      const error = await saveCenterChoice(dist.id, rec.id, step.center.id)
      if (error) {
        console.error(`${LOG} save center failed`, error)
        return k.end('failed')
      }
      console.log(`${LOG} center chosen ben=${ben.id} center=${step.center.id}`)
      // 🔴 חנוכה תשפ״ז: מיד אחרי הבחירה "אין אפשרות לשנות", ואחריה הודעת השובר במייל.
      return [{
        type: 'simpleMessage',
        files: [...k.files('center_success_lock', { center: step.label }), ...k.files('center_voucher_notice')],
      }, hangup()]
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 הקו של חלוקה בשלבים — תפריט קבוע של 5 מקשים (לבקשת המשתמש 23.11 ו-30.11):
//   1 רישום   — רק בשלב "רישום פתוח" (בהכנה: מספרי ניסיון בלבד); אחרי הרישום —
//               שיוך כרטיס (cardRoute)
//   2 זכאות   — ת"ז + תאריך לידה ⇒ נרשם ואושר / זכאי להגיש / זמן הרישום חלף
//   3 המוקד   — שם המוקד + ימים ושעות אם פורסמו; מי שעוד לא בחר מועבר לבחירה;
//               בשלב "החלוקה פתוחה" גם הסכום ושיוך כרטיס
//   4 הודעות כלליות — נוסח שהצוות מעדכן במסך הנוסחים
//   5 שובר בפקס — ת"ז + הטלפון שבמערכת + מספר פקס
// ─────────────────────────────────────────────────────────────────────────────

async function phasedLine(k: Kit, live: LiveDistribution, rules: DistRules): Promise<TlResult> {
  const phase = rules.phase
  const test = isTestCaller(rules, k.ctx.phone)
  const choice = tapped(k.ctx.params[MENU_VAR])
  // 🔴 מועד הסגירה (הגדרות → שיתוף חלוקות חגים) סוגר את הרישום גם בשלב "רישום פתוח"
  const deadline = phase === 'registration' && await isRegistrationDeadlinePassed()
  const regOpen = (phase === 'registration' && (!deadline || test)) || (phase === 'setup' && test)
  // 🔴 16.12 (שלמה): מיד בכניסה לקו, לפי מספר המתקשר — נדחה ידנית לא נכנס (שומע את הסיבה),
  // נדחה אוטומטית שומע לעדכן שוב את סדר הדורות, ואחריה התפריט הרגיל.
  let lead: TlFile[] = []
  if (!choice) {
    const g = await entryGate(k)
    if ('reply' in g) return g.reply
    lead = g.lead
  }
  // 🔴 06.12: שלב "החלוקה פתוחה" = תפריט 4 המקשים (שיוך · מוקד · מייל · פקס).
  if (phase === 'distribution') return await distributionLine(k, live, choice, lead)
  if (!choice) {
    const distName = `${live.name}${live.year ? ` ${live.year}` : ''}`
    // 🔴 "הרישום נסגר" = שלב בחירת המוקדים: מקש 1 בחירת מוקד, מקש 2 זכאות (המקשים האחרים נשארים פעילים, לא מוכרזים).
    // 🔴 02.12: מרגע המועד (22:00) — "המערכת סגורה כעת" מיד בפתיחה, בלי תפריט. מספרי ניסיון עוברים.
    if (phase === 'closed' && !test && centersClosedForAll(live.centers_deadline, live.centers_deadline_extended)) return k.end('centers_deadline_over')
    if (phase === 'closed') return menu(MENU_VAR, ['1', '2'], [...lead, ...k.files('phase_menu_centers', { distribution: distName })], { timeout: 7 })
    const intro = regOpen ? 'phase_menu_open' : phase === 'setup' ? 'phase_menu_setup' : 'phase_menu'
    return menu(MENU_VAR, ['1', '2', '3', '4', '5'], [...lead, ...k.files(intro, { distribution: distName })], { timeout: 7 })
  }
  console.log(`${LOG} callId=${k.ctx.callId} phase=${phase} key=${choice}${test ? ' TEST' : ''} caller=...${String(k.ctx.phone ?? '').replace(/\D/g, '').slice(-4) || 'חסוי'}`)
  if (choice === '2') return await phoneEligibility(k, live.id, rules, regOpen)
  if (choice === '3') {
    // מי שעוד לא בחר — ישר לבחירת המוקד (השער "בחירת מוקדים" עדיין קובע אם היא פתוחה).
    return await phoneHearCenter(k, live.id, rules, (ben, lead) => centers(k, 'pick', { ben, lead }))
  }
  if (choice === '4') return k.end('general_announcements')
  if (choice === '5') return await phoneFaxVoucher(k, live.id)
  if (phase === 'closed' && !regOpen) {
    return await phonePickCenter(k, live.id, rules, ben => centers(k, 'pick', { ben, lead: [], skipApproval: true }))
  }
  if (regOpen) return await phoneRegistration(k, { ...live, registration_open: true, phone_only: true, phone_number: rules.phoneNumber })
  if (phase === 'setup') return k.end('phase_not_open')
  // אחרי הרישום, מקש 1 הוא שיוך הכרטיס (זיהוי לפי מספר המתקשר; "האיסוף טרם נפתח" עד שנפתח).
  return await cardRoute(k)
}

/** הבדיקה בכניסה לקו (rejectionGate). תקלה בשליפה — לא חוסמים ולא משמיעים. */
async function entryGate(k: Kit): Promise<{ reply: TlResult } | { lead: TlFile[] }> {
  try {
    const g = callerEntryGate(await findMembersByPhone(k.ctx.phone ?? ''))
    if (g.block) {
      console.log(`${LOG} callId=${k.ctx.callId} entry: blocked (manual reject)`)
      const [key, vars] = manualRejectMessage(g.block.reason)
      return { reply: k.end(key, vars) }
    }
    if (g.notice) console.log(`${LOG} callId=${k.ctx.callId} entry: lineage fault notice`)
    return { lead: g.notice ? k.files('lineage_fault_notice') : [] }
  } catch {
    return { lead: [] }
  }
}

const ACT_ID_VARS = ['act_id', 'act_id2', 'act_id3', 'act_id4', 'act_id5', 'act_id6']

/**
 * הפעלת כרטיס וטעינתו: טלפון רשום + ת"ז תואמת, ורק אז בקשת כרטיס נדרשים, שיוך וטעינה
 * (cardForMember). הסכום הוא amount_per_family של החלוקה, לא קבוע בקוד.
 */
async function activateCard(k: Kit, live: LiveDistribution): Promise<TlResult> {
  const { params, callId, phone } = k.ctx
  const dist = await latestDistribution<CardDist>('id, amount_per_family, card_expiry, test_mode, pickup_open')
  if (!dist || dist.id !== live.id) return k.end('failed')
  if (!dist.pickup_open) return k.end('card_pickup_closed')

  const candidates = await findMembersByPhone(phone)
  if (!candidates.length) {
    console.log(`${LOG} callId=${callId} activation: phone not registered`)
    return k.end('card_phone_unknown')
  }
  const tries = keyedTries(params, ACT_ID_VARS)
  const attempt = tries.attempt
  // 🔴 06.12 (שלמה): "של הבעל או של האשה" רק כשכל המשפחות על המספר נשואות; אחרת נוסח כללי.
  const askKey = candidates.every(c => asksParentBirth(c)) ? 'activation_ask_id' : 'activation_ask_id_single'
  const ask = (name: string, lead: TlFile[]) =>
    askDigits(name, ID_DIGITS, [...lead, ...k.files(askKey)], { min: 1, maskLog: true, post: true })
  if (attempt < 0) return ask(ACT_ID_VARS[0], [])
  if (tries.leftover) return ask(ACT_ID_VARS[attempt + 1], tries.first ? [] : k.files('card_id_not_on_phone'))

  const match = matchFamilyByPhoneAndId(candidates, digitsOnly(params[ACT_ID_VARS[attempt]]))
  if (!match.ok) {
    console.log(`${LOG} callId=${callId} activation: id not on phone (attempt ${attempt + 1})`)
    return tries.hasNext ? ask(ACT_ID_VARS[attempt + 1], k.files('card_id_not_on_phone')) : k.end('card_id_not_on_phone')
  }
  const ben = candidates.find(c => c.id === match.familyId)
  if (!ben) return k.end('failed')
  return await cardForMember(k, dist, ben, k.files('identify', { name: nameFile(readableName(ben)) }))
}


// ─────────────────────────────────────────────────────────────────────────────
// 🔴 06.12 — קו "החלוקה פתוחה" (לבקשת שלמה), 4 מקשים:
//   1 שיוך כרטיס — טלפון רשום + ת"ז של הבעל או האשה (activateCard)
//   2 המוקד שלכם — זיהוי לפי הטלפון (ת"ז רק בטלפון משותף/לא מזוהה) ⇒ מוקד, כתובת,
//     ימים בשבוע ושעות (בלי תאריך עברי) + אזהרה. המשפט לכל מוקד מוקלט מראש.
//   3 כתובת המייל — ת"ז ⇒ "נשלח לכתובת שמתחילה ב…" (מוסתרת, קול רגיל)
//   4 שובר בפקס — ת"ז ⇒ רשום? ⇒ תאריך לידה ⇒ מספר פקס ⇒ נרשם בטבלה
// ─────────────────────────────────────────────────────────────────────────────
const DC_ID_VARS = ['dc_id', 'dc_id2', 'dc_id3']
const EMAIL_ID_VARS = ['em_id', 'em_id2', 'em_id3']
const MAILV_ID_VARS = ['mv_id', 'mv_id2', 'mv_id3']

async function distributionLine(k: Kit, live: LiveDistribution, choice: string, lead: TlFile[] = []): Promise<TlResult> {
  if (!choice) return menu(MENU_VAR, ['1', '2', '3', '4', '5'], [...lead, ...k.files('phase_menu_dist')], { timeout: 7 })
  console.log(`${LOG} callId=${k.ctx.callId} phase=distribution key=${choice}`)
  if (choice === '1') return await activateCard(k, live)
  if (choice === '2') return await assignedCenterRoute(k, live)
  if (choice === '3') return await voucherEmailRoute(k, live)
  if (choice === '4') return await phoneFaxVoucher(k, live.id)
  if (choice === '5') return await voucherByEmailRoute(k, live)
  return k.end('reg_goodbye')
}

type RecRow = { id: string; center_id: string | null; approval_status: string | null }

/**
 * זיהוי המשפחה בשלב החלוקה (מקשים 2 ו-5): לפי הטלפון; ת"ז רק בטלפון משותף
 * (הכרעה בין משפחות אותו מספר) או כשהטלפון לא מזוהה.
 */
async function identifyRecipient(k: Kit, live: LiveDistribution, vars: string[], promptKey: string, multiKey: string):
  Promise<{ ben: Member; rec: RecRow } | { reply: TlResult }> {
  const { params, phone } = k.ctx
  const cols = 'id, center_id, approval_status'
  const onPhone = await findMembersByPhone(phone)
  const withRec: { ben: Member; rec: RecRow }[] = []
  for (const b of onPhone.slice(0, 10)) {
    const rec = await getRecipient(live.id, b.id, cols)
    if (rec) withRec.push({ ben: b, rec })
  }

  let hit: { ben: Member; rec: RecRow | null } | null = null
  if (withRec.length === 1) {
    hit = withRec[0]
  } else if (withRec.length > 1) {
    // טלפון משותף — ההכרעה רק בין המשפחות של אותו מספר.
    const attempt = lastAttempt(params, vars)
    const ask = (name: string, lead: TlFile[]) =>
      askDigits(name, ID_DIGITS, [...lead, ...k.files(multiKey)], { min: 1, maskLog: true, post: true })
    if (attempt < 0) return { reply: ask(vars[0], []) }
    const m = matchFamilyByPhoneAndId(withRec.map(x => x.ben), digitsOnly(params[vars[attempt]]))
    if (!m.ok) {
      return { reply: attempt + 1 < vars.length ? ask(vars[attempt + 1], k.files('card_id_not_on_phone')) : k.end('card_id_not_on_phone') }
    }
    hit = withRec.find(x => x.ben.id === m.familyId) ?? null
  } else {
    // הטלפון אינו מזוהה (או שאף משפחה עליו אינה רשומה) — ת"ז.
    const id = await identifyById(k, vars, promptKey)
    if ('reply' in id) return id
    hit = { ben: id.ben, rec: await getRecipient(live.id, id.ben.id, cols) }
  }
  if (!hit) return { reply: k.end('failed') }
  const { ben, rec } = hit
  { const rj = rejectedStop(k, ben); if (rj) return { reply: rj } }
  if (isAwaitingFix(ben)) return { reply: k.end('awaiting_fix') }
  if (!rec || rec.approval_status === 'rejected') return { reply: k.end('phase_not_registered') }
  if (rec.approval_status !== 'approved') return { reply: k.end('pending_approval') }
  return { ben, rec }
}

async function assignedCenterRoute(k: Kit, live: LiveDistribution): Promise<TlResult> {
  const id = await identifyRecipient(k, live, DC_ID_VARS, 'center_ask_id', 'center_ask_id_multi')
  if ('reply' in id) return id.reply
  const { ben, rec } = id
  if (!rec.center_id) return k.end('center_none')
  if (await isCenterPostponed(live.id, rec.center_id)) return k.end('center_postponed')

  const c = await getSpokenCenter(rec.center_id)
  console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} hear assigned center=${rec.center_id}`)
  return [{
    type: 'simpleMessage',
    // 🔴 06.12 (שלמה): האזהרה קודם, ורק אחריה המוקד, הכתובת והימים.
    files: [...k.files('center_strict_warning'), ...k.files('center_assigned', assignedCenterVars(c))],
  }, hangup()]
}

// ─────────────────────────────────────────────────────────────────────────────
// מקש 5 (06.12): שליחת השובר למייל הרשום, והסבר איך לקבל אותו לכל כתובת —
// מייל לתיבת החגים עם ת"ז בלבד בנושא (lib/holidayVoucherMail, בלי הגבלה).
// ⚠️ שליחה אחת לכל שיחה: המרכזיה עלולה לשלוח את אותה פנייה פעמיים.
// ─────────────────────────────────────────────────────────────────────────────
const _emailSendDedup = new Map<string, number>()

async function voucherByEmailRoute(k: Kit, live: LiveDistribution): Promise<TlResult> {
  const id = await identifyRecipient(k, live, MAILV_ID_VARS, 'mailv_ask_id', 'mailv_ask_id_multi')
  if ('reply' in id) return id.reply
  const { ben, rec } = id
  if (!rec.center_id) return k.end('center_none')
  const key = `${k.ctx.callId || 'nocall'}:${rec.id}`
  const now = Date.now()
  for (const [kk, at] of _emailSendDedup) if (now - at > 10 * 60_000) _emailSendDedup.delete(kk)
  if (_emailSendDedup.has(key)) return k.end('mailv_sent')
  _emailSendDedup.set(key, now)
  const r = await sendVoucherToRegisteredEmail(live.id, ben.id)
  console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} voucher by email: ${r}`)
  if (r === 'no_email') return k.end('mailv_no_email')
  if (r !== 'sent') return k.end('mailv_failed')
  return k.end('mailv_sent')
}

async function voucherEmailRoute(k: Kit, live: LiveDistribution): Promise<TlResult> {
  const id = await identifyById(k, EMAIL_ID_VARS, 'email_ask_id')
  if ('reply' in id) return id.reply
  const { ben } = id
  const rec = await getRecipient(live.id, ben.id, 'id, approval_status')
  if (!rec || rec.approval_status !== 'approved') return k.end('phase_not_registered')
  const { email, sent } = await getVoucherEmail(live.id, ben.id)
  const hint = spokenEmailHint(email)
  console.log(`${LOG} callId=${k.ctx.callId} ben=${ben.id} email hint ${hint ? (sent ? 'sent' : 'not-sent') : 'none'}`)
  if (!hint) return k.end('email_none')
  // ⚠️ ערך טקסט (לא TlFile): המשפט כולו קטע אחד, שאינו באינדקס הקול ⇒ קול רגיל.
  return k.end(sent ? 'email_sent_to' : 'email_will_send', { email: hint })
}
