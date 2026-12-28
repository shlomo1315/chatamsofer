// שוברים לפי דרישה בשלוחת היולדות: 2 = למייל הרשום, 3 = לפקס.
// הפקס עובר באותו מנגנון של חלוקת החגים: מתג "שליחה אוטומטית / רישום בלבד",
// רישום הבקשה למשרד כשהשליחה נכשלת, מעקב מסירה, ופקס אחד למשפחה ביום.
//
// 🔴 לפקס נדרשת גם ת"ז: הזיהוי בשלוחה הוא לפי מספר המתקשר בלבד, והשובר (עם ת"ז
// וכתובת) נשלח לכל מספר שיוקש. למייל אין צורך — הוא יוצא רק לכתובת הרשומה.
import { getServiceClient } from '@/lib/apiAuth'
import { digitsOnly } from '@/lib/idLookup'
import { getFaxMode, saveFaxRequest } from '@/lib/holidayFaxRequests'
import { emailMaternityVouchers, loadVoucherSet, maternityFaxPdf, MATERNITY_FAX_SCOPE, type VoucherSet } from '@/lib/maternityVouchersFor'
import { askDigits } from '../modules'
import { sendFax } from '../interaction'
import { stage, validFaxNumber, type RegKit } from './holidayRegistration'
import { logActivity } from './maternityData'
import type { TlResult } from '../types'

const LOG = '[telephony:main/maternity:vouchers]'
const vars6 = (p: string) => [p, `${p}2`, `${p}3`, `${p}4`, `${p}5`, `${p}6`] as const
export const VOUCHER_FAX_VARS = { id: vars6('mf_id'), fax: vars6('mf_fx') } as const

/** השוברים הזמינים. תקלה בבדיקה = אין תפריט, והשיחה ממשיכה לחיבור כרטיס כרגיל. */
export async function vouchersOf(beneficiaryId: string): Promise<VoucherSet | null> {
  try {
    const db = getServiceClient()
    return db ? await loadVoucherSet(db, beneficiaryId) : null
  } catch (e) {
    console.error(`${LOG} lookup failed`, e)
    return null
  }
}

// ⚠️ שליחה אחת לכל שיחה: המרכזיה עלולה לשלוח את אותה פנייה פעמיים.
const _mailDedup = new Map<string, { at: number; result: Promise<'sent' | 'no_email' | 'failed'> }>()

export async function voucherByEmail(k: RegKit, set: VoucherSet): Promise<TlResult> {
  const db = getServiceClient()
  if (!db) return k.end('voucher_failed')
  const { callId } = k.ctx
  const now = Date.now()
  for (const [key, v] of _mailDedup) if (now - v.at > 10 * 60_000) _mailDedup.delete(key)
  const key = `${callId || 'nocall'}:${set.aid.id}`
  let hit = callId ? _mailDedup.get(key) : undefined
  if (!hit) {
    hit = {
      at: now,
      result: emailMaternityVouchers(db, set).catch((e) => { console.error(`${LOG} mail failed`, e); return 'failed' as const }),
    }
    _mailDedup.set(key, hit)
    const r = await hit.result
    console.log(`${LOG} callId=${callId} aid=${set.aid.id} email: ${r}`)
    if (r === 'sent') await logActivity('phone_voucher_email', 'maternity_aid', set.aid.id, { callId, channel: 'technoline', kinds: set.kinds })
  }
  const r = await hit.result
  return k.end(r === 'sent' ? 'voucher_email_sent' : r === 'no_email' ? 'voucher_no_email' : 'voucher_failed')
}

const idKey = (v: string | null | undefined) => digitsOnly(String(v ?? '')).replace(/^0+/, '')

export async function voucherByFax(k: RegKit, set: VoucherSet, beneficiaryId: string): Promise<TlResult> {
  const { callId } = k.ctx
  const idStage = stage(k, VOUCHER_FAX_VARS.id, (name, lead) =>
    askDigits(name, 9, [...lead, ...k.files('voucher_ask_id')], { min: 1, maskLog: true, post: true }))
  if ('reply' in idStage) return idStage.reply
  const typed = idKey(idStage.value)
  if (!typed || ![set.ben.id_number, set.ben.spouse_id_number].some((v) => idKey(v) === typed)) {
    console.log(`${LOG} callId=${callId} aid=${set.aid.id} fax: id mismatch`)
    return idStage.retry('voucher_id_mismatch')
  }

  const db = getServiceClient()
  if (!db) return k.end('voucher_failed')
  // ⚠️ הערך הוא callId: פנייה כפולה של אותה שיחה שומעת "נשלח", ולא "כבר נשלח היום".
  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
  const dayKey = `maternity_fax_day:${beneficiaryId}:${day}`
  const owner = callId || 'nocall'
  const { data: prior } = await db.from('app_settings').select('value').eq('key', dayKey).maybeSingle()
  if (prior) return k.end((prior as { value?: string }).value === owner ? 'voucher_fax_sent' : 'voucher_fax_already_today')

  const fx = stage(k, VOUCHER_FAX_VARS.fax, (name, lead) =>
    askDigits(name, 10, [...lead, ...k.files('voucher_ask_fax')], { min: 1, post: true }))
  if ('reply' in fx) return fx.reply
  if (!validFaxNumber(fx.value)) return fx.retry('voucher_fax_invalid')

  const request = {
    distributionId: MATERNITY_FAX_SCOPE, beneficiaryId, recipientId: set.aid.id, familyName: set.familyName,
    idLast3: typed.slice(-3), fax: fx.value, center: '',
  }
  // לא נשלח עכשיו — הבקשה נשמרת למשרד. ת"ז לא נשמרת: רק שלוש ספרות אחרונות.
  const queue = async (reason: 'register_only' | 'send_failed'): Promise<TlResult> => {
    const saved = await saveFaxRequest(db, { ...request, reason })
    console.log(`${LOG} callId=${callId} aid=${set.aid.id} fax request ${saved ? 'saved' : 'SAVE FAILED'} reason=${reason}`)
    return k.end(saved ? 'voucher_fax_queued' : 'voucher_failed')
  }
  if (await getFaxMode(db, MATERNITY_FAX_SCOPE) === 'register') return queue('register_only')

  // ⚠️ insert ולא upsert: ההתנגשות על המפתח היא הנעילה (גם מול שתי שיחות במקביל).
  const { error } = await db.from('app_settings').insert({ key: dayKey, value: owner, updated_at: new Date().toISOString() })
  if (error) return k.end('voucher_fax_already_today')

  let faxCode = ''
  try {
    const pdf = await maternityFaxPdf(db, set)
    const res = await sendFax({
      to: fx.value, pdfBase64: Buffer.from(pdf).toString('base64'), fileName: 'voucher.pdf', ref: set.aid.id,
    })
    if (!res.ok) throw new Error(res.code ?? res.error)
    faxCode = typeof res.data.faxCode === 'string' ? res.data.faxCode : ''
  } catch (e) {
    console.error(`${LOG} callId=${callId} aid=${set.aid.id} fax failed: ${e instanceof Error ? e.message : String(e)}`)
    await db.from('app_settings').delete().eq('key', dayKey)
    return queue('send_failed')
  }
  // קוד מעקב (MyFax): אם המסירה תיכשל, הבקשה חוזרת לממתינים במסך המשרד.
  if (faxCode) await saveFaxRequest(db, { ...request, reason: 'phone_sent' }, faxCode).catch(() => false)
  await logActivity('phone_voucher_fax', 'maternity_aid', set.aid.id, { callId, channel: 'technoline', kinds: set.kinds })
  console.log(`${LOG} callId=${callId} aid=${set.aid.id} fax sent${faxCode ? ` code=${faxCode}` : ''}`)
  return k.end('voucher_fax_sent')
}
