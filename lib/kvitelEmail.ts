import type { SupabaseClient } from '@supabase/supabase-js'
import { MAX_LINES, validateLine, type KvitelLineInput, type KvitelRequestType } from '@/lib/kvitel'
import { askClaudeJson } from '@/lib/kvitelAi'
import { ingestKvitel, reprocessKvitelRequest, type KvitelSubmission } from '@/lib/kvitelIngest'
import type { KvitelAttachmentText, UnreadAttachment } from '@/lib/kvitelAttachments'

// ─────────────────────────────────────────────────────────────────────────────
// ערוץ המייל של הקוויטלאך: מייל לתיבה k@ מפוענח לשורות (שם, בן/בת, שם האם, בקשה).
//
// שני שלבים:
//   1. פענוח לפי תבנית ("משה בן שרה - לרפואה שלימה"), שורה אחר שורה. מהיר, בלי AI.
//   2. אם נשאר טקסט שלא פוענח, או שלא נמצאו שמות, ה-AI מפענח את כל המייל.
// כל שורה שהפענוח לא בטוח בה מסומנת, ואז הבקשה נכנסת ל"לבדיקה" ולא ל-Word.
// המייל נשמר גם בתיבה הרגילה (inbound_emails). כאן רק קולטים ממנו את השמות.
// ─────────────────────────────────────────────────────────────────────────────

export const KVITEL_MAILBOX = (process.env.KVITEL_MAILBOX || 'k@chasamsofer.info').toLowerCase()
const MAX_TEXT = 6000
// מייל עם יותר מ-MAX_LINES שמות מתפצל לכמה בקשות; מעל התקרה הזו נשארת הערה בבקשה.
const EMAIL_MAX_LINES = 400
// הערה שפותחת כל בקשה שהפענוח לא הבין: הלשונית סופרת ומסמנת לפיה.
export const MANUAL_REVIEW_NOTE = 'לבדיקה ידנית'

// התיבה k@ בשני הדומיינים של הארגון, וגם k+משהו@ (plus-addressing).
const MAILBOX_LOCAL = KVITEL_MAILBOX.split('@')[0]
const MAILBOX_DOMAINS = new Set([KVITEL_MAILBOX.split('@')[1], 'chasamsofer.info', 'chasamsofer.co.il'])

export function isKvitelMailbox(recipients: string[]): boolean {
  return recipients.some(r => {
    const a = (r.match(/<([^>]+)>/)?.[1] ?? r).toLowerCase().trim()
    if (a === KVITEL_MAILBOX) return true
    const [local, domain] = a.split('@')
    return !!domain && MAILBOX_DOMAINS.has(domain) && (local === MAILBOX_LOCAL || local.startsWith(`${MAILBOX_LOCAL}+`))
  })
}

// קוויטלאך מגיעים בפועל גם לתיבות אחרות (m@, office@) עם "קויטל" בנושא.
// תשובה או העברה (Re:/Fwd:/השב) היא שרשור, לא בקשה חדשה.
const KVITEL_SUBJECT = /קו?ויטל|kvit(e|i)l/i
const FORWARD_SUBJECT = /^\s*(fw|fwd|tr|הועבר)\s*:/i
const REPLY_SUBJECT = /^\s*(re|aw|השב|תשובה)\s*:/i
const isReplySubject = (subject: string) => REPLY_SUBJECT.test(subject)
// תשובה (Re:) עם "קויטל" בנושא נקלטת, עם חיתוך הציטוט (bodyLines). העברה (Fwd) בתיבה אחרת לא.
export function isKvitelSubject(subject: string): boolean {
  return KVITEL_SUBJECT.test(subject) && !FORWARD_SUBJECT.test(subject)
}

// תשובה אוטומטית או "תודה" בלבד: רק אלה לא נקלטים כבקשה לבדיקה ידנית. כל חשד אחר נקלט.
const AUTO_SENDER = /^(mailer-daemon|postmaster|no-?reply|do-?not-?reply)@/i
const AUTO_SUBJECT = /^\s*(automatic reply|auto-?reply|autoreply|out of office|undeliverable|delivery status notification|mail delivery|failure notice|מענה אוטומטי|תשובה אוטומטית|הודעה אוטומטית|לא ניתן למסירה)/i
const THANKS_ONLY = /^(תודה( רבה)?( מאוד)?|אמן|בסדר|קיבלתי|תודה על הכל|thanks?|thank you|ok|okay)[\s!.,]*$/i
export function isAutoReplyMail(m: { subject: string; text: string; fromEmail: string; hasFiles?: boolean }): boolean {
  if (AUTO_SENDER.test(m.fromEmail.trim()) || AUTO_SUBJECT.test(m.subject)) return true
  if (m.hasFiles) return false
  const body = bodyLines(m.text, false, true).join(' ').trim()
  return !!body && body.length <= 40 && THANKS_ONLY.test(body)
}

// איך זוהה מייל קוויטל: לפי התיבה k@, לפי הנושא בתיבה אחרת, או לפי התוכן.
// Resend מוסר רק את היעד הסופי כשתיבה מועברת (Google dual-delivery), ולכן k@ המקורית לפעמים אבודה.
// מייל כזה ("לא ידוע לאיזו תיבה נשלח": unresolvedMailbox) נקלט אם בטקסט שלו יש שם בתבנית "X בן/בת Y".
// כל הזיהויים חוץ מ-k@ נקלטים רק אם נמצא בהם שם (handleKvitelEmail). מייל מכתובת הארגון עצמו לא נקלט בהם.
export function detectKvitelEmail(m: {
  recipients: string[]; subject: string; fromEmail: string; isOrgAddr: (a: string) => boolean
  text?: string; unresolvedMailbox?: boolean
}): 'mailbox' | 'subject' | 'content' | null {
  if (isKvitelMailbox(m.recipients)) return 'mailbox'
  if (m.isOrgAddr(m.fromEmail.toLowerCase())) return null
  if (isKvitelSubject(m.subject)) return 'subject'
  if (m.unresolvedMailbox && m.text && !FORWARD_SUBJECT.test(m.subject) && !isReplySubject(m.subject)
    && parseKvitelEmailText(m.subject, stripYedaPhoneNoise(decodeEntities(m.text))).lines.length > 0) return 'content'
  return null
}

// פילוח מייל קוויטל לפי סוג, להצגה ולמיון במסך. נשמר בתחילת הערת הבקשה ("סוג: ...").
export type KvitelMailKind = 'names' | 'phone' | 'attachment' | 'auto' | 'unclear'
export const KVITEL_KIND_LABEL: Record<KvitelMailKind, string> = {
  names: 'רשימת שמות', phone: 'שאלון טלפוני עם הקלטה', attachment: 'קובץ מצורף', auto: 'תשובה אוטומטית', unclear: 'לא ברור',
}
export const KVITEL_KIND_PREFIX = 'סוג: '
export function classifyKvitelMail(m: { names: number; hasRecording: boolean; hasFiles: boolean; auto: boolean; fromFile?: boolean }): KvitelMailKind {
  if (m.hasRecording) return 'phone'
  if (m.auto) return 'auto'
  if (m.fromFile) return 'attachment'
  if (m.names > 0) return 'names'
  return m.hasFiles ? 'attachment' : 'unclear'
}

// גוף שהגיע מ-HTML נשאר לפעמים עם &quot; ו-&#39;, ואז לרפו&quot;ש לא מזוהה.
export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
}

// מיילים מהמרכזיה הישנה (ידע פון) נושאים קישורים לשאלון וחתימה של החברה. זה רעש, ונטפרי עלול
// לחסום בגללו את מסך הקוויטלעך. מוסרים אותו, בלי לפגוע בתוכן אמיתי.
// ⚠️ אותה לוגיקה במיגרציות 20261116_kvitel_strip_yedaphone.sql ו-20261117_kvitel_strip_forward_header.sql, ושינוי כאן מחייב שינוי שם.
export function stripYedaPhoneNoise(text: string): string {
  if (!/yeda-phone|ידע\s*[-–]?\s*פון/i.test(text)) return text
  return text
    // כותרת הודעה מועברת: שולח, כתובות מייל וקו "Forwarded message".
    .replace(/(^|\n)[^\n]*(?:-{3,}\s*Forwarded|[\w.+-]+@[\w-]+\.[\w.-]+)[^\n]*/gi, '')
    .replace(/(^|\n)[^\n]*ידע\s*[-–]?\s*פון[\s\S]*$/, '')
    .replace(/(^|\n)[^\n]*(?:הגדרות השאלון|לצפי[הת]? בתוצאות השאלון)[^\n]*/g, '')
    .replace(/[<\[(]*https?:\/\/[^\s<>\])]*yeda-phone[^\s<>\])]*[>\])]*/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const TYPE_WORDS: [KvitelRequestType, RegExp][] = [
  ['refua', /רפו(א|ו)ה|רפו"ש|רפוש|רפ"ש|לרפו|בריאות/],
  ['parnasa', /פרנס/],
  // כולל קיצורים: זיווה"ג (זיווג הגון), זוו"ה.
  ['zivug', /זיווג|זווג|זיווה"?ג|זווה"?ג|זוו"ה|שידוך/],
  ['zera', /זרע של קיימא|זרעא חייא|זש"ק|זשק|זחו"ק|זחוק|פרי בטן|ילדים/],
  ['hatzlacha', /הצלח/],
  ['yeshua', /ישוע|ברכה/],
]

// מזהה סוג בקשה מתוך טקסט חופשי. מילה שלא מוכרת → "אחר" עם הטקסט עצמו.
export function guessRequestType(text: string): { requestType: KvitelRequestType; requestNote: string | null } | null {
  const t = text.replace(/^[\s\-–—:,.]+|[\s\-–—:,.]+$/g, '')
  if (!t) return null
  for (const [key, re] of TYPE_WORDS) if (re.test(t)) return { requestType: key, requestNote: null }
  return { requestType: 'other', requestNote: t.slice(0, 80) }
}

// "שם בן/בת שם-האם [- בקשה]". שם האם נגמר במפריד, או במילת בקשה מוכרת (לרפואה, שיזכה).
// ⚠️ לא "כל מילה שמתחילה ב-ל": "פעשא לאה" היה נחתך ל"פעשא".
const LINE_RE = /^(.+?)\s+(בן|בת|ב"ר|בר)\s+(.+?)(?:\s*[-–—:,]\s*(.+)|\s+((?:ל|ש|ל?ה)(?:רפו|רפ"ש|פרנס|זיווג|זווג|זיווה|זווה|זוו"ה|שידוך|זרע|זש"ק|זשק|זחו"ק|הצלח|ישוע|ברכה|בריאות|יזכה|תזכה|שלום)\S*.*))?$/

// מייל שהועבר (Fwd): הבקשה היא ההודעה המועברת עצמה, ולכן ממשיכים לקרוא אחרי
// הכותרת שלה ומדלגים רק על שורות הכותרת (מאת, תאריך, נושא, אל).
// ב-Outlook גם העברה מסומנת "-----Original Message-----": נחשב העברה רק כשהנושא הוא Fw/Fwd,
// אחרת זה ציטוט של תשובה, ושם עוצרים.
const FORWARD_MARK = /^-{2,}\s*(forwarded message|הודעה שהועברה|הודעה מועברת)\s*-*$/i
const ORIGINAL_MARK = /^-{3,}\s*original message\s*-*$/i
const FORWARD_HEADER = /^(from|date|sent|subject|to|cc|מאת|תאריך|נשלח|נושא|אל|עותק)\s*:/i
export const isForwardSubject = (subject: string) => /^\s*(fw|fwd|הועבר)\s*:/i.test(subject)

// שורות התוכן: עד החתימה או הציטוט של מייל קודם, בלי מספור ותבליטים.
function bodyLines(text: string, forwarded = false, reply = false): string[] {
  const out: string[] = []
  let inForwardHeader = false
  for (const raw of decodeEntities(text).slice(0, MAX_TEXT).split(/\r?\n/)) {
    const line = raw.trim()
    if (FORWARD_MARK.test(line) || (forwarded && ORIGINAL_MARK.test(line))) { inForwardHeader = true; continue }
    if (inForwardHeader) {
      if (FORWARD_HEADER.test(line)) continue
      inForwardHeader = false
      if (!line) continue
    }
    if (/^(--\s*$|__|On .+wrote:|ב.+כתב|-----Original|נשלח מ)/.test(line)) break
    // תשובה: כותרת הציטוט של Outlook (From:/מאת:) פותחת את המייל הקודם
    if (reply && /^(from|sent|מאת|נשלח)\s*:/i.test(line)) break
    if (!line || line.startsWith('>') || /^[-_=]{3,}$/.test(line)) continue
    out.push(line.replace(/^[\d]+[.)]\s*|^[•*\-–]\s*/, ''))
  }
  return out
}

export interface ParsedKvitelEmail {
  lines: KvitelLineInput[]
  flags: (string | null)[]
  leftover: string[]   // שורות שלא פוענחו (לא ברכות/חתימה)
  found?: number       // כמה שמות נמצאו לפני החיתוך ל-MAX_LINES
}

// מילים שאינן שמות: פתיחה וסגירה של מייל.
const NOISE = /^(שלום|שלו"ם|בס"ד|ב"ה|בסייעתא|לכבוד|תודה|בברכה|נא להזכיר|נא להתפלל|אבקש|מצורפים|השמות|רשימת)/

// שורה שכולה בקשה כללית ("לרפואה שלימה") — לא שם שלא פוענח.
const isRequestLine = (l: string) => { const g = guessRequestType(l); return !!g && g.requestType !== 'other' && l.length < 40 }

export function parseKvitelEmailText(subject: string, text: string): ParsedKvitelEmail {
  // בקשה כללית לכל המייל ("לרפואה שלימה" בנושא או בשורה נפרדת) לשורות שאין להן בקשה.
  const lines = bodyLines(text, isForwardSubject(subject), isReplySubject(subject))
  const general = [subject, ...lines.filter(l => !LINE_RE.test(l))]
    .filter(isRequestLine).map(l => guessRequestType(l)).find(Boolean) ?? null

  const out: ParsedKvitelEmail = { lines: [], flags: [], leftover: [] }
  for (const line of lines) {
    const parts = line.split(/[;]|,(?=[^,]*\s(?:בן|בת)\s)/).map(p => p.trim()).filter(Boolean)
    let matched = false
    for (const part of parts) {
      const m = part.match(LINE_RE)
      if (!m) continue
      matched = true
      const own = guessRequestType(m[4] ?? m[5] ?? '')
      const req = own ?? general
      const v = validateLine({
        name: m[1], relation: m[2] === 'בת' ? 'bat' : 'ben', parentName: m[3],
        requestType: req?.requestType ?? '', requestNote: req?.requestNote ?? null,
      }, out.lines.length, { optionalRequest: true })
      if (!v.ok) { out.leftover.push(part); continue }
      // "נתן בן שרה מלכה לתפילה בציון": המשפט נבלע בשם האם. נשאר ל-AI ומסומן.
      const longParent = m[3].trim().split(/\s+/).length > 3
      if (longParent) out.leftover.push(part)
      out.lines.push(v.line)
      out.flags.push(
        longParent ? 'שם האם ארוך, ייתכן שנבלע בו טקסט'
        : m[2] === 'ב"ר' || m[2] === 'בר' ? 'בן או בת? (נכתב ב"ר)'
          : req?.requestType === 'other' ? 'בקשה חופשית מהמייל' : null,
      )
    }
    if (!matched && !NOISE.test(line) && !isRequestLine(line)) out.leftover.push(line)
  }
  out.found = out.lines.length
  out.lines = out.lines.slice(0, EMAIL_MAX_LINES)
  out.flags = out.flags.slice(0, EMAIL_MAX_LINES)
  return out
}

interface AiLine { name: string; relation: 'ben' | 'bat'; parentName: string; requestType: string; requestNote?: string | null; sure?: boolean }

// פענוח AI למייל שלא פוענח לפי תבנית. כל שורה שה-AI לא בטוח בה מסומנת.
export async function aiParseKvitelEmail(subject: string, text: string): Promise<{ lines: KvitelLineInput[]; flags: (string | null)[] } | null> {
  const res = await askClaudeJson<{ lines: AiLine[] }>({
    system: 'אתה מפענח מיילים שנשלחים לתיבת קוויטלאך (שמות לתפילה על ציון צדיק). חלץ כל אדם: שם פרטי, בן או בת, שם האם, וסוג הבקשה. אל תמציא שמות ואל תתקן כתיב. ענה JSON בלבד.',
    prompt: `סוגי בקשה מותרים: refua (רפואה), parnasa (פרנסה), zivug (זיווג), zera (זרע של קיימא), hatzlacha (הצלחה), yeshua (ישועה וברכה), other (אחר, עם requestNote קצר).
החזר {"lines":[{"name":"","relation":"ben|bat","parentName":"","requestType":"","requestNote":null,"sure":true}]}.
requestType ריק ("") כשלא נאמרה בקשה, ואל תמציא בקשה. sure=false כשחסר שם האם או כשלא ברור אם בן או בת.
בקשה שנכתבה פעם אחת ומתייחסת לכמה שמות (למשל אחרי רשימת שמות, או "לכולם"): שייך אותה לכל אחד מהשמות, במלואה ובאותו נוסח בדיוק, ולא רק לשם הראשון או האחרון.

נושא: ${subject}
${text.slice(0, MAX_TEXT)}`,
    maxTokens: 2000, timeoutMs: 20000,
  })
  if (!res || !Array.isArray(res.lines)) return null
  const lines: KvitelLineInput[] = []
  const flags: (string | null)[] = []
  for (const l of res.lines.slice(0, EMAIL_MAX_LINES)) {
    const v = validateLine(l as unknown as Record<string, unknown>, lines.length, { optionalRequest: true })
    if (!v.ok) continue
    lines.push(v.line)
    flags.push(l.sure === false ? 'פענוח AI לא בטוח' : null)
  }
  return { lines, flags }
}

// נקרא מ-webhook של Resend לכל מייל קוויטל (ראו detectKvitelEmail). בטוח לקריאה חוזרת (sourceRef = message-id).
// מייל לתיבה k@ נקלט תמיד: בלי שם מפוענח (תמונה, קובץ לא נקרא, כשל AI) הוא נכנס כבקשה "לבדיקה ידנית"
// עם המקור. חריג: תשובה אוטומטית ו"תודה" בלבד. מייל בתיבה אחרת (לפי הנושא) נקלט רק אם נמצא בו שם.
// קבצים מצורפים (Word, PDF, טקסט) מפוענחים כמו הגוף, והשמות מהגוף ומהקבצים מתאחדים לבקשה אחת.
export interface KvitelEmailMessage {
  messageId: string; fromEmail: string; fromName: string | null; subject: string; text: string
  attachments?: KvitelAttachmentText[]
  // הקלטה מצורפת (שאלון טלפוני). מייל עם הקלטה נקלט לבדיקה גם כשלא נמצא בו שם, כי השם בהקלטה.
  recordingUrl?: string | null
  // המייל הגיע לתיבה k@: גם בלי שם מפוענח הוא נקלט כבקשה לבדיקה ידנית (חוץ מתשובה אוטומטית ו"תודה")
  mailbox?: boolean
  // זוהה לפי התוכן בלבד (התיבה המקורית אבדה בהעברה): נקלט רק עם שם, ותמיד לבדיקה
  viaContent?: boolean
  // קבצים מצורפים שלא נקראו (תמונה, doc, xls, גדול): הצוות פותח אותם במקור
  unreadFiles?: UnreadAttachment[]
}

// בקשה גדולה מ-MAX_LINES מתפצלת לכמה בקשות של אותו מייל. הראשונה נושאת את ה-message-id, והשאר "#2", "#3".
function splitSubmission(d: KvitelSubmission): KvitelSubmission[] {
  if (d.lines.length <= MAX_LINES) return [d]
  const n = Math.ceil(d.lines.length / MAX_LINES)
  return Array.from({ length: n }, (_, i) => {
    const from = i * MAX_LINES, to = from + MAX_LINES
    return {
      ...d,
      lines: d.lines.slice(from, to), lineFlags: d.lineFlags?.slice(from, to),
      sourceRef: i ? `${d.sourceRef}#${i + 1}` : d.sourceRef,
      recordingUrl: i ? null : d.recordingUrl,
      note: [d.note, `חלק ${i + 1} מתוך ${n} של אותו מייל`].filter(Boolean).join(' · '),
    }
  })
}

// הבקשות הנוספות נקלטות לפני הראשונה: אם הקליטה נופלת באמצע, ניסיון חוזר ימשיך (sourceRef מונע כפילות),
// והבקשה הראשונה שקיימת מסמנת שכל המייל נקלט.
async function ingestExtras(db: SupabaseClient, parts: KvitelSubmission[]): Promise<string | null> {
  for (const extra of parts.slice(1)) {
    const res = await ingestKvitel(db, extra)
    if (!res.ok) return res.error
  }
  return null
}

export async function handleKvitelEmail(db: SupabaseClient, m: KvitelEmailMessage): Promise<{ ok: boolean; requestId?: string; status?: string; skipped?: string; duplicate?: boolean }> {
  const { count } = await db.from('kvitel_requests').select('id', { count: 'exact', head: true })
    .eq('channel', 'email').eq('source_ref', m.messageId)
  if (count) return { ok: true, duplicate: true }

  const d = await decodeKvitelEmail(m)
  if (!d) return { ok: true, skipped: 'no-names' }
  if (await sameMailRequest(db, d)) return { ok: true, duplicate: true }
  const parts = splitSubmission(d)
  const extrasErr = await ingestExtras(db, parts)
  if (extrasErr) { console.error('[kvitel-email] ingest failed:', extrasErr); return { ok: false } }
  const res = await ingestKvitel(db, parts[0])
  if (!res.ok) { console.error('[kvitel-email] ingest failed:', res.error); return { ok: false } }
  return { ok: true, requestId: res.requestId, status: res.status }
}

// קליטה מחדש של מייל מלשונית המייל: בקשה קיימת שעוד לא נשלחה מקבלת את הפענוח החדש במקום השורות
// הישנות (אותה בקשה, בלי כפילות); מייל שעוד לא נקלט נקלט עכשיו. בקשה שכבר נשלחה לציון לא נוגעים בה.
export async function reingestKvitelEmail(db: SupabaseClient, m: KvitelEmailMessage): Promise<
  { ok: true; requestId: string; status: string; lines: number; created: boolean } | { ok: false; error: string; noNames?: boolean }
> {
  const { data: cur } = await db.from('kvitel_requests').select('id, status')
    .eq('channel', 'email').eq('source_ref', m.messageId).maybeSingle()
  if (cur && cur.status !== 'pending' && cur.status !== 'review') return { ok: false, error: 'הבקשה כבר נשלחה לציון או בוטלה, ולכן לא נקלטת מחדש' }
  const d = await decodeKvitelEmail(m)
  if (!d) return { ok: false, error: 'לא נמצא במייל אף שם', noNames: true }
  const parts = splitSubmission(d)
  if (cur) {
    const extrasErr = await ingestExtras(db, parts)
    if (extrasErr) return { ok: false, error: extrasErr }
    const res = await reprocessKvitelRequest(db, cur.id, parts[0], { replaceLines: true })
    if (!res.ok) return res
    return { ok: true, requestId: cur.id, status: res.status, lines: res.lines, created: false }
  }
  const same = await sameMailRequest(db, d)
  if (same) return { ok: true, requestId: same.id, status: same.status, lines: d.lines.length, created: false }
  const extrasErr = await ingestExtras(db, parts)
  if (extrasErr) return { ok: false, error: extrasErr }
  const res = await ingestKvitel(db, parts[0])
  if (!res.ok) return { ok: false, error: res.error }
  return { ok: true, requestId: res.requestId, status: res.status, lines: d.lines.length, created: true }
}

// אותו מייל שהגיע פעמיים עם message-id שונה (העברה חוזרת, עותק מתיבה אחרת): אותו שולח ואותו
// תוכן כבר נקלטו כבקשה, ולא נוצרת בקשה שנייה. מייל עם הקלטה לא נבדק כך: כל הקלטה היא פנייה נפרדת.
async function sameMailRequest(db: SupabaseClient, d: KvitelSubmission): Promise<{ id: string; status: string } | null> {
  if (d.recordingUrl || !d.rawText || !d.email) return null
  const { data } = await db.from('kvitel_requests').select('id, status')
    .eq('channel', 'email').eq('contact_email', d.email.toLowerCase()).eq('raw_text', d.rawText)
    .limit(1).maybeSingle()
  return data ?? null
}

// הפענוח עצמו: תבנית, ו-AI כשהתבנית לא מצאה או השאירה שורות. null = לא נמצא אף שם.
async function decodeKvitelEmail(m: KvitelEmailMessage): Promise<KvitelSubmission | null> {
  m = { ...m, subject: decodeEntities(m.subject), text: stripYedaPhoneNoise(decodeEntities(m.text)) }
  const files = (m.attachments ?? []).filter(a => a.text.trim())
  const sources = [m.text, ...files.map(f => f.text)]
  const all: ParsedKvitelEmail = { lines: [], flags: [], leftover: [] }
  let found = 0
  for (const src of sources) {
    const p = parseKvitelEmailText(m.subject, src)
    all.lines.push(...p.lines); all.flags.push(...p.flags); all.leftover.push(...p.leftover)
    found += p.found ?? p.lines.length
  }
  // הטקסט המלא: הגוף ואחריו כל קובץ עם שמו, גם ל-AI וגם למקור שנשמר בבקשה.
  const fullText = [m.text, ...files.map(f => `[קובץ מצורף: ${f.filename}]\n${f.text}`)].join('\n\n')

  let parsed: { lines: KvitelLineInput[]; flags: (string | null)[] } = {
    lines: all.lines.slice(0, EMAIL_MAX_LINES), flags: all.flags.slice(0, EMAIL_MAX_LINES),
  }
  const from = files.length ? 'מהמייל ומהקובץ המצורף' : 'מהמייל'
  let note = `פוענח ${from} לפי תבנית`
  let aiFailed = false
  if (!parsed.lines.length || all.leftover.length) {
    const ai = await aiParseKvitelEmail(m.subject, fullText)
    // כשל AI (מפתח, זמן, תשובה לא תקינה) שונה מ"אין שמות": נרשם בנפרד, והמייל נקלט לבדיקה ידנית
    if (!ai) { aiFailed = true; console.error('[kvitel-email] ה-AI נכשל בפענוח:', m.messageId) }
    else if (ai.lines.length >= parsed.lines.length) { parsed = ai; note = `פוענח ${from} ב-AI` }
    else if (all.leftover.length) note = `נשארו ${all.leftover.length} שורות שלא פוענחו — יש לבדוק את המקור`
    if (!ai && all.leftover.length) note = `נשארו ${all.leftover.length} שורות שלא פוענחו (ה-AI נכשל) — יש לבדוק את המקור`
  }
  const recordingUrl = m.recordingUrl || null
  // תמונה קטנה (לוגו בחתימה) לא נחשבת כשיש שמות; בלי שמות כל קובץ שלא נקרא נרשם.
  const unread = (m.unreadFiles ?? []).filter(f => !parsed.lines.length || !f.smallImage)
  const unreadList = unread.map(f => f.filename).join(', ')
  let manual = false
  let auto = false
  if (!parsed.lines.length && !recordingUrl) {
    if (!m.mailbox) return null
    // תשובה אוטומטית לא נעלמת: נקלטת כבקשה מבוטלת עם המקור, כדי שיהיה אפשר לראות שהגיעה
    auto = isAutoReplyMail({ subject: m.subject, text: m.text, fromEmail: m.fromEmail, hasFiles: !!unread.length })
    if (!auto && !aiFailed) console.log('[kvitel-email] לא נמצאו שמות, נקלט לבדיקה ידנית:', m.messageId)
    manual = true
    note = auto ? 'תשובה אוטומטית או "תודה" בלבד, לא נדרש טיפול'
      : `${MANUAL_REVIEW_NOTE}: ${aiFailed ? 'ה-AI נכשל בפענוח המייל' : 'לא זוהו שמות במייל'}${unread.length ? `, קבצים שלא נקראו: ${unreadList}` : ''}. יש לקרוא את המקור`
  } else if (unread.length) note = `${note} · קבצים שלא נקראו: ${unreadList}`
  if (m.viaContent) note = `זוהה לפי התוכן: לא ידוע לאיזו תיבה נשלח (ייתכן k@ שהועבר), יש לבדוק · ${note}`
  if (recordingUrl) note = parsed.lines.length
    ? `${note} · שאלון טלפוני: השם מהתמלול האוטומטי, יש לבדוק מול ההקלטה`
    : 'שאלון טלפוני: לא זוהה שם בתמלול, יש להאזין להקלטה ולהקליד את השם'
  // יותר שמות ממה שנכנס לבקשה אחת: לא נבלעים בשקט, הבקשה עוברת לבדיקה.
  const truncated = found > EMAIL_MAX_LINES
  if (truncated) note = `נמצאו ${found} שמות, נקלטו ${EMAIL_MAX_LINES} הראשונים — יש לבדוק את המקור`

  const bodyNames = parseKvitelEmailText(m.subject, m.text).lines.length
  const kind = classifyKvitelMail({
    names: parsed.lines.length, hasRecording: !!recordingUrl, hasFiles: !!(m.unreadFiles?.length || files.length), auto,
    fromFile: !bodyNames && files.length > 0 && parsed.lines.length > 0,
  })
  note = `${KVITEL_KIND_PREFIX}${KVITEL_KIND_LABEL[kind]} · ${note}`

  return {
    channel: 'email',
    // שורות שלא פוענחו → כל הבקשה לבדיקה, גם אם הסוכן לא סימן דבר.
    status: auto ? 'cancelled'
      : manual || m.viaContent || note.includes('נשארו') || truncated || unread.length || recordingUrl ? 'review' : undefined,
    email: m.fromEmail, contactName: m.fromName,
    lines: parsed.lines, lineFlags: recordingUrl ? parsed.lines.map((_, i) => parsed.flags[i] || 'תמלול אוטומטי של שאלון טלפוני, לבדוק מול ההקלטה') : parsed.flags,
    recordingUrl,
    rawText: manual
      ? `${m.subject}\nמאת: ${m.fromName ? `${m.fromName} ` : ''}<${m.fromEmail}>\n\n${fullText}${unread.length ? `\n\n[קבצים שלא נקראו]\n${unread.map(f => `${f.filename}${f.url ? ` ${f.url}` : ''}`).join('\n')}` : ''}`.slice(0, MAX_TEXT)
      : `${m.subject}\n\n${fullText}`.slice(0, MAX_TEXT),
    sourceRef: m.messageId, note,
  }
}
