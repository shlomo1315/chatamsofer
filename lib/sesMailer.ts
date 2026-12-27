import { Readable } from 'node:stream'
import nodemailer, { type Transporter } from 'nodemailer'
import MimeNode from 'nodemailer/lib/mime-node'
import type { SupabaseClient } from '@supabase/supabase-js'

// ─────────────────────────────────────────────────────────────────────────────
// שליחה דרך Amazon SES (SMTP), לגיליון השבועי. נבנה אחרי ויחי (23.12.2026):
// Resend קיבל 11,311 מיילים ו-9,811 מהם נכשלו אצלו.
//
// למה SMTP ולא ה-API: ל-SES אין צרופה בקישור, וה-API דורש את כל המייל (24MB)
// בבקשה אחת בזיכרון. ב-SMTP הקובץ נטען פעם אחת וזורם במנות קטנות לכל נמען.
// (25.11: שליחת הקבצים מתוך הזיכרון הפילה את השרת, 1GB בלבד.)
//
// המתג: app_settings.bulk_mail_provider (עמודת text), בלי פריסה:
//   'resend' או חסר = כמו קודם · 'ses-test' = רק מיילי ניסיון ב-SES · 'ses' = הכול.
// ─────────────────────────────────────────────────────────────────────────────

export const PROVIDER_KEY = 'bulk_mail_provider'
export type BulkProvider = 'resend' | 'ses-test' | 'ses'

export async function bulkProvider(db: SupabaseClient): Promise<BulkProvider> {
  const { data, error } = await db.from('app_settings').select('value').eq('key', PROVIDER_KEY).maybeSingle()
  // תקלת מסד אינה "Resend": בלי תשובה ברורה לא שולחים, והסבב הבא ינסה שוב
  if (error) throw new Error(`קריאת ספק הדיוור נכשלה: ${error.message}`)
  const v = String((data as { value?: unknown } | null)?.value ?? '').replace(/"/g, '').trim()
  return v === 'ses' || v === 'ses-test' ? v : 'resend'
}

export interface BulkMail {
  from: string
  to: string
  subject: string
  html: string
  text: string
  replyTo?: string
  headers?: Record<string, string>
  attachments?: { filename: string; content: Buffer }[]
}
export interface BulkResult { data: { id: string } | null; error: { message: string; name?: string; statusCode?: number; uncertain?: boolean } | null }

const REGION = process.env.SES_REGION || 'eu-central-1'
export const SES_CONFIG_SET = process.env.SES_CONFIG_SET || 'chasamsofer-bulk'
/** כמה מיילים בדרך במקביל. כל אחד מחזיק רק מנות קטנות, לא עותק של הקבצים. */
export const SES_MAX_IN_FLIGHT = 6

const CHUNK = 64 * 1024
export function chunked(buf: Buffer, onEnd?: () => void): Readable {
  return Readable.from((function* () {
    for (let i = 0; i < buf.length; i += CHUNK) yield buf.subarray(i, i + CHUNK)
    onEnd?.()
  })(), { objectMode: false })
}

// הקובץ מקודד פעם אחת לכל השליחה. קידוד מחדש לכל נמען (18MB) היה תופס את רוב המעבד של השרת.
const encoded = new WeakMap<Buffer, Map<string, Promise<Buffer>>>()
function encodePart(a: { filename: string; content: Buffer }): Promise<Buffer> {
  let byName = encoded.get(a.content)
  if (!byName) encoded.set(a.content, byName = new Map())
  let part = byName.get(a.filename)
  if (!part) {
    const node = new MimeNode(undefined, { filename: a.filename })
    node.setHeader('Content-Transfer-Encoding', 'base64')
    node.setHeader('Content-Disposition', 'attachment')
    byName.set(a.filename, part = node.setContent(a.content).build() as Promise<Buffer>)
  }
  return part
}

let transport: Transporter | null = null
export function setSesTransportForTest(t: Transporter | null) { transport = t }
function getTransport(): Transporter {
  if (transport) return transport
  const user = process.env.SES_SMTP_USER, pass = process.env.SES_SMTP_PASS
  if (!user || !pass) throw new Error('פרטי החיבור ל-Amazon SES חסרים בשרת (SES_SMTP_USER / SES_SMTP_PASS)')
  transport = nodemailer.createTransport({
    host: `email-smtp.${REGION}.amazonaws.com`, port: 465, secure: true, auth: { user, pass },
    pool: true, maxConnections: SES_MAX_IN_FLIGHT, maxMessages: 50,
    // 0: ברירת המחדל שולחת שוב לבד עד 5 פעמים אחרי ניתוק, ואז ייתכן מייל כפול או קובץ חתוך
    maxRequeues: 0,
    connectionTimeout: 30_000, greetingTimeout: 30_000, socketTimeout: 180_000,
  } as Parameters<typeof nodemailer.createTransport>[0])
  return transport
}

/** "250 Ok 0107018f...-000000" ⇒ המזהה שמופיע גם בדיווחי המסירה (mail.messageId) */
export const sesMessageId = (response: unknown): string | null =>
  /^250\s+Ok\s+(\S+)/i.exec(String(response ?? ''))?.[1] ?? null

/** חריגה מקצב: ממתינים ומנסים שוב בלי לספור ניסיון. מכסה יומית שנגמרה אינה חריגה מקצב. */
export const isSesThrottle = (message: string) => /454/.test(message) && /maximum sending rate/i.test(message)

/** אותה צורת תשובה כמו Resend, כדי שהשולח יטפל בשני הספקים באותו קוד. */
export async function sendViaSes(mail: BulkMail): Promise<BulkResult> {
  // אמזון מקבלת מייל רק אחרי שכולו הגיע. ניתוק לפני סוף הקובץ = לא נשלח; אחריו = לא ידוע.
  let started = false, bodyDone = !mail.attachments?.length
  try {
    const parts = await Promise.all((mail.attachments ?? []).map(encodePart))
    const tr = getTransport()
    started = true
    const info = await tr.sendMail({
      from: mail.from, to: mail.to, subject: mail.subject, html: mail.html, text: mail.text, replyTo: mail.replyTo,
      headers: { ...mail.headers, 'X-SES-CONFIGURATION-SET': SES_CONFIG_SET },
      attachments: parts.map((p, i) => ({ raw: chunked(p, i === parts.length - 1 ? () => { bodyDone = true } : undefined) })),
    })
    const id = sesMessageId(info.response)
    // המייל התקבל אבל בלי מזהה מוכר: לא מדווחים כישלון, כדי שלא יישלח פעמיים
    if (!id) console.error('[ses] תשובה בלי מזהה:', info.response)
    return { data: { id: id ?? '' }, error: null }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    if (isSesThrottle(message)) return { data: null, error: { message, name: 'rate_limit_exceeded', statusCode: 429 } }
    const refused = !!(e as { responseCode?: number }).responseCode
    return { data: null, error: started && bodyDone && !refused ? { message, uncertain: true } : { message } }
  }
}
