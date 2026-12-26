// שכבת Interaction API המשותפת של טכנוליין (https://api.tlivr.com/) לשלוש המערכות.
// כל קריאה נבדקת: status === "OK"/"Ok" (ivrFilesApi, campaignApi, mailingListsApi) או ok === true (accountApi).
//
// ⚠️ ה-IP היוצא של השרת חייב להיות מאושר ב"אבטחת API" (campaignApi/ivrFilesApi), אחרת errorCode -99.
// ⚠️ מפתחות לא נרשמים בלוג ולא מוחזרים בשגיאות.
import { ProxyAgent, fetch as undiciFetch } from 'undici'
import { accountConfig, getSystem } from './systems'
import type { TelephonySystemId } from './types'
import { myfaxConfigured, myfaxSend } from '../fax/myfax'
import { callRows, logOutgoing, phonesOf, type CallKind } from '../outgoingLog'

const BASE = 'https://api.tlivr.com'

export type ApiResult<T = Record<string, unknown>> = { ok: true; data: T } | { ok: false; error: string; code?: string }

type Json = Record<string, unknown>

function failFrom(json: Json | null, http: number): { ok: false; error: string; code?: string } {
  if (!json) return { ok: false, error: `HTTP ${http}` }
  const code = json.errorCode !== undefined ? String(json.errorCode) : json.error !== undefined ? String(json.error) : undefined
  const note = String(json.messige ?? json.message ?? json.note ?? json.error ?? '')
  return { ok: false, code, error: `${code ? `שגיאה ${code}` : 'שגיאה'}${note && note !== code ? `: ${note}` : ''}` }
}

// 🔴 2.12: השרת ב-ECS מקבל IP ציבורי חדש בכל פריסה, וטכנוליין דורשת IP מאושר (-99), ולכן שיחת הקוד
// נכשלה מיד אחרי פריסה. כשמוגדר TECHNOLINE_PROXY_URL (http://user:pass@host:port), כל הקריאות
// לטכנוליין יוצאות דרך פרוקסי עם IP קבוע (Elastic IP), ואותו IP מאשרים פעם אחת בטכנוליין.
// בלי המשתנה: fetch רגיל, כמו קודם.
let proxyAgent: ProxyAgent | null = null
let proxyAgentFor = ''

function technolineFetch(url: string, init: RequestInit): Promise<Response> {
  const proxy = process.env.TECHNOLINE_PROXY_URL?.trim()
  if (!proxy) return fetch(url, init)
  if (!proxyAgent || proxyAgentFor !== proxy) { proxyAgent = new ProxyAgent(proxy); proxyAgentFor = proxy }
  return undiciFetch(url, { ...(init as Record<string, unknown>), dispatcher: proxyAgent } as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>
}

async function send(url: string, init: RequestInit, kind: 'status' | 'ok'): Promise<ApiResult<Json>> {
  try {
    const res = await technolineFetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(20_000) })
    const json = await res.json().catch(() => null) as Json | null
    const good = kind === 'status' ? String(json?.status ?? '').toUpperCase() === 'OK' : json?.ok === true
    if (!json || !good) return failFrom(json, res.status)
    return { ok: true, data: json }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

function keyOf(system: TelephonySystemId): string | null {
  return getSystem(system).apiKey
}

/** ivrFilesApi.php — שלוחות, תיקיות וקבצים. query = פרמטרי action, form = גוף (extensionSet). */
export async function ivrApi(
  system: TelephonySystemId, action: string, query: Record<string, string> = {}, form?: Record<string, string> | FormData,
): Promise<ApiResult<Json>> {
  const apiKey = keyOf(system)
  if (!apiKey) return { ok: false, error: 'חסר מפתח API למערכת', code: 'not_configured' }
  const q = new URLSearchParams({ action, ...query, apiKey })
  const init: RequestInit = { method: form ? 'POST' : 'GET' }
  if (form instanceof FormData) init.body = form
  else if (form) init.body = new URLSearchParams(form)
  return send(`${BASE}/ivrFilesApi.php?${q}`, init, 'status')
}

/** מה לרשום על השיחה בכרטיס המשפחה. בלעדיו נרשם שיצאה שיחה, בלי תוכן. */
export type CallLog = { kind: CallKind; body?: string }

// כל שיחה יוצאת עוברת באחת משתי הפונקציות שלמטה, ולכן הרישום כאן ולא אצל הקוראים.
// ⚠️ שליחה לרשימת תפוצה (mailingList) אינה נרשמת: המספרים נמצאים אצל טכנוליין.
function recordCalls(system: TelephonySystemId, phones: unknown, res: ApiResult<Json>, log?: CallLog) {
  void logOutgoing(callRows({
    phones: phonesOf(phones), kind: log?.kind ?? 'call', body: log?.body, ok: res.ok, error: res.ok ? null : res.error, source: system,
  }))
}

/** campaignApi.php — תמיד POST ב-JSON, ודורש IP מורשה. */
export async function campaignApi(system: TelephonySystemId, action: string, body: Json = {}, log?: CallLog): Promise<ApiResult<Json>> {
  const apiKey = keyOf(system)
  if (!apiKey) return { ok: false, error: 'חסר מפתח API למערכת', code: 'not_configured' }
  const res = await send(`${BASE}/campaignApi.php`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, action, apiKey }),
  }, 'status')
  if (action === 'campaignRun') recordCalls(system, body.phones, res, log)
  return res
}

/**
 * 06.12: campaignRun עם קובץ שמע מצורף (audioFile, multipart). לפי התיעוד, קובץ קיים
 * בשם/כתובת אינו נתמך — הקובץ נשלח בכל הפעלה. phones נשלח כ-JSON בשדה הטופס.
 */
export async function campaignRunWithAudio(system: TelephonySystemId, fields: Record<string, string>, audio: { bytes: Uint8Array; name: string }): Promise<ApiResult<Json>> {
  const apiKey = keyOf(system)
  if (!apiKey) return { ok: false, error: "חסר מפתח API למערכת", code: "not_configured" }
  const form = new FormData()
  form.set("action", "campaignRun"); form.set("apiKey", apiKey)
  for (const [k, v] of Object.entries(fields)) form.set(k, v)
  form.set("audioFile", new Blob([audio.bytes as BlobPart], { type: "audio/wav" }), audio.name)
  const res = await send(`${BASE}/campaignApi.php`, { method: "POST", body: form }, "status")
  recordCalls(system, fields.phones, res, { kind: 'recording', body: fields.title })
  return res
}

/** accountApi.php — מפתח חשבון בכותרת (לא ב-URL). */
export async function accountApi(action: string, body?: Json): Promise<ApiResult<Json>> {
  const { accountKey } = accountConfig()
  if (!accountKey) return { ok: false, error: 'חסר מפתח חשבון טכנוליין', code: 'not_configured' }
  const headers: Record<string, string> = { 'X-Account-Key': accountKey }
  if (body) headers['Content-Type'] = 'application/json'
  return send(`${BASE}/accountApi.php?action=${encodeURIComponent(action)}`, {
    method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined,
  }, 'ok')
}

/**
 * faxApi.php — שליחת פקס יוצא (PDF ב-base64) מחשבון טכנוליין.
 * ⚠️ דורש בחשבון: שירות פקס פעיל עם מכסה, ו"כתיבה דרך API" מופעלת באיזור האישי
 * (אחרת api_writes_disabled). המפתח הוא מפתח החשבון — אותו של accountApi.
 */
// 06.12: כשמוגדר חשבון MyFax (MYFAX_EMAIL+MYFAX_PASSWORD) הפקס יוצא דרכו, ומוחזר faxCode למעקב
// מצב (faxStatus). בלי החשבון: טכנוליין, כמו קודם.
export async function sendFax(input: { to: string; pdfBase64: string; fileName: string; ref?: string; subject?: string }): Promise<ApiResult<Json>> {
  if (myfaxConfigured()) {
    const r = await myfaxSend(input)
    return r.ok ? { ok: true, data: { faxCode: r.faxCode, provider: 'myfax' } } : { ok: false, error: r.error, code: 'myfax' }
  }
  const { accountKey } = accountConfig()
  if (!accountKey) return { ok: false, error: 'חסר מפתח חשבון טכנוליין', code: 'not_configured' }
  return send(`${BASE}/faxApi.php?action=send`, {
    method: 'POST',
    headers: { 'X-Api-Key': accountKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: input.to, fileBase64: input.pdfBase64, fileName: input.fileName,
      ...(input.ref ? { ref: input.ref.slice(0, 64) } : {}),
      ...(input.subject ? { subject: input.subject } : {}),
    }),
  }, 'ok')
}

/** mailingListsApi.php — רשימות תפוצה ומספרים. POST ב-JSON; מחזיר status "Ok". */
export async function mailingListApi(system: TelephonySystemId, action: string, body: Json = {}): Promise<ApiResult<Json>> {
  const apiKey = keyOf(system)
  if (!apiKey) return { ok: false, error: 'חסר מפתח API למערכת', code: 'not_configured' }
  return send(`${BASE}/mailingListsApi.php`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, action, apiKey }),
  }, 'status')
}
