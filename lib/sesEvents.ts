import { createVerify, X509Certificate } from 'node:crypto'

// דיווחי המסירה של Amazon SES, שמגיעים דרך SNS ל-/api/webhooks/ses-events.
// SNS חותם כל הודעה. בלי אימות החתימה והנושא, כל אחד יכול לזייף "נמסר" או להסיר נמענים.

export interface SnsMessage {
  Type?: string; MessageId?: string; TopicArn?: string; Message?: string; Timestamp?: string
  Subject?: string; Token?: string; SubscribeURL?: string
  Signature?: string; SignatureVersion?: string; SigningCertURL?: string
}

const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com$/
export function isSnsUrl(raw: unknown, pem = false): boolean {
  try {
    const u = new URL(String(raw))
    return u.protocol === 'https:' && !u.port && !u.username && SNS_HOST.test(u.hostname) && (!pem || !u.search && !u.hash && /^\/SimpleNotificationService-[A-Za-z0-9]+\.pem$/.test(u.pathname))
  } catch { return false }
}

/** המחרוזת לחתימה, לפי התיעוד של SNS: שדות קבועים בסדר אלפביתי, שם וערך בשורות נפרדות. */
export function snsStringToSign(m: SnsMessage): string {
  const keys: (keyof SnsMessage)[] = m.Type === 'Notification'
    ? ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type']
    : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type']
  return keys.filter(k => m[k] != null).map(k => `${k}\n${m[k]}\n`).join('')
}

const certs = new Map<string, string>()
async function loadCert(url: string): Promise<string> {
  const hit = certs.get(url)
  if (hit) return hit
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`cert ${res.status}`)
  const pem = await res.text()
  if (certs.size >= 10) certs.clear()
  certs.set(url, pem)
  return pem
}

export async function verifySns(m: SnsMessage, topicArn: string, getCert: (url: string) => Promise<string> = loadCert): Promise<boolean> {
  if (!topicArn || m.TopicArn !== topicArn || !m.Signature || !isSnsUrl(m.SigningCertURL, true)) return false
  if (m.SignatureVersion !== '1' && m.SignatureVersion !== '2') return false
  try {
    const key = new X509Certificate(await getCert(m.SigningCertURL!)).publicKey
    return createVerify(m.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1').update(snsStringToSign(m), 'utf8').verify(key, m.Signature, 'base64')
  } catch { return false }
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => v && typeof v === 'object' ? v as Obj : {}

/** אירוע SES ⇒ אותה צורה כמו אירועי Resend, כדי שהמעקב (lib/gilyonotBounces.ts) יטפל בשניהם. null = לא רלוונטי. */
export function mapSesEvent(ev: unknown): { id: string; type: string; data: Obj } | null {
  const e = obj(ev)
  const id = String(obj(e.mail).messageId ?? '')
  if (!id) return null
  switch (e.eventType ?? e.notificationType) {
    case 'Delivery': return { id, type: 'email.delivered', data: {} }
    case 'Complaint': return { id, type: 'email.complained', data: {} }
    case 'Bounce': {
      const b = obj(e.bounce)
      return { id, type: 'email.bounced', data: { bounce: { type: String(b.bounceType ?? ''), subType: b.bounceSubType } } }
    }
    case 'Reject': return { id, type: 'email.failed', data: { provider: 'Amazon', failed: { reason: String(obj(e.reject).reason ?? 'Reject') } } }
    case 'Rendering Failure': return { id, type: 'email.failed', data: { provider: 'Amazon', failed: { reason: String(obj(e.failure).errorMessage ?? 'Rendering Failure') } } }
    default: return null // Send, DeliveryDelay: עוד אין תוצאה סופית
  }
}
