import type { SupabaseClient } from '@supabase/supabase-js'
import { MAX_LINES, normalizePhone, validateLine, type KvitelLineInput, type KvitelRequestType } from '@/lib/kvitel'
import { withTranscript } from '@/lib/kvitelView'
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
// תיבת הקוויטלעך הישנה (Gmail). הציבור עדיין כותב אליה, והיא מעבירה ל-k@: בהעברה אוטומטית
// ה-To נשאר הכתובת הישנה, ובהעברה ידנית או בסקריפט ה-From הוא הכתובת הישנה.
export const KVITEL_LEGACY_MAILBOX = (process.env.KVITEL_LEGACY_MAILBOX || 'k6056157010@gmail.com').toLowerCase()
// גוף המייל והקבצים יחד. קוויטל משפחתי ב-PDF עובר בקלות 6000 תווים.
const MAX_TEXT = 20000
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
    if (a === KVITEL_MAILBOX || a === KVITEL_LEGACY_MAILBOX) return true
    const [local, domain] = a.split('@')
    return !!domain && MAILBOX_DOMAINS.has(domain) && (local === MAILBOX_LOCAL || local.startsWith(`${MAILBOX_LOCAL}+`))
  })
}

// תשובה (Re:/השב) ל-k@: נקלטת, עם חיתוך הציטוט (bodyLines).
const REPLY_SUBJECT = /^\s*(re|aw|השב|תשובה)\s*:/i
const isReplySubject = (subject: string) => REPLY_SUBJECT.test(subject)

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

// מייל קוויטל = רק מייל שנשלח לתיבה k@ (החלטת שלמה, 10.12).
// ⚠️ עד 10.12 זוהו גם מיילים לתיבות אחרות: לפי "קויטל" בנושא, ולפי תוכן ("X בן Y") כשהתיבה "לא ידועה".
// בפועל זה שלף מיילים של המשרד (יחוס, לידה, תקלות רישום) כבקשות קוויטל, ו-k@ לא אבדה אף פעם:
// בבדיקה של 14 יום כל 60 מיילי k@ הגיעו עם to_email=k@. לכן אין זיהוי אחר.
export function detectKvitelEmail(m: { recipients: string[] }): 'mailbox' | null {
  return isKvitelMailbox(m.recipients) ? 'mailbox' : null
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

/** השולח המקורי של מייל שהתיבה הישנה העבירה, מכותרת ההעברה. null = לא הועבר משם, או בלי כותרת. */
export function originalSender(fromEmail: string, text: string): { email: string; name: string | null } | null {
  if (fromEmail.trim().toLowerCase() !== KVITEL_LEGACY_MAILBOX) return null
  const lines = decodeEntities(text).replace(/[\u200e\u200f\u202a-\u202e]/g, '').split(/\r?\n/).map(l => l.trim())
  const at = lines.findIndex(l => FORWARD_MARK.test(l))
  if (at < 0) return null
  for (const l of lines.slice(at + 1, at + 8)) {
    const m = /^(?:from|מאת)\s*:\s*(.*?)<?([\w.+-]+@[\w-]+\.[\w.-]+)>?\s*$/i.exec(l)
    if (m) return { email: m[2].toLowerCase(), name: m[1].replace(/"/g, '').trim() || null }
  }
  return null
}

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

// מקטע אחד לפענוח AI. קוויטל ארוך (קובץ עם עשרות שמות) מתחלק לכמה מקטעים שמפוענחים במקביל:
// בקריאה אחת עם תקרת 2000 טוקנים התשובה נקטעה באמצע, ה-JSON נזרק וכל המייל נשאר "ה-AI נכשל" (02.12).
const AI_CHUNK_CHARS = 3500
const AI_MAX_CHUNKS = 8
// תחילת הטקסט נשלחת עם כל מקטע שאינו הראשון, כדי ש"בנם"/"בתם" במקטע מאוחר יידעו מי ההורים.
const AI_CONTEXT_CHARS = 600

export function splitForAi(text: string): string[] {
  const chunks: string[] = []
  let cur = ''
  for (const line of text.split('\n')) {
    if (cur && cur.length + line.length + 1 > AI_CHUNK_CHARS) { chunks.push(cur); cur = '' }
    cur = cur ? `${cur}\n${line}` : line
  }
  if (cur.trim()) chunks.push(cur)
  return chunks.slice(0, AI_MAX_CHUNKS)
}

const AI_SYSTEM = 'אתה מפענח מיילים וקבצים שנשלחים לתיבת קוויטלאך (שמות לתפילה על ציון צדיק). חלץ כל אדם: שם פרטי, בן או בת, שם האם, וסוג הבקשה. אל תמציא שמות ואל תתקן כתיב. ענה JSON בלבד.'
const AI_RULES = `סוגי בקשה מותרים: refua (רפואה), parnasa (פרנסה), zivug (זיווג), zera (זרע של קיימא), hatzlacha (הצלחה), yeshua (ישועה וברכה), other (אחר, עם requestNote קצר).
החזר {"lines":[{"name":"","relation":"ben|bat","parentName":"","requestType":"","requestNote":null,"sure":true}]}.
requestType ריק ("") כשלא נאמרה בקשה, ואל תמציא בקשה. sure=false כשחסר שם האם או כשלא ברור אם בן או בת.
בקשה שנכתבה פעם אחת ומתייחסת לכמה שמות (למשל אחרי רשימת שמות, או "לכולם"): שייך אותה לכל אחד מהשמות, במלואה ובאותו נוסח בדיוק, ולא רק לשם הראשון או האחרון.
משפחה: "וזו'" או "וזוג'" היא האשה של האיש שלפניה (relation=bat, ושם האם שלה כפי שנכתב). "בנם X" או "בתם Y" הם ילדי הזוג: שם האם שלהם הוא שם האשה (למשל "יואל בן חנה וזו' טאבא בת שרה, בנם יעקב" ⇒ יעקב בן טאבא). ילד שאמו לא ידועה: sure=false.
תואר (מרת, הרב, ר', א"מ, חמותי) אינו חלק מהשם. "הלוי"/"הכהן" נשארים בשם.`

// פענוח AI למייל שלא פוענח לפי תבנית. כל שורה שה-AI לא בטוח בה מסומנת.
// null = כל המקטעים נכשלו. partial = חלק מהמקטעים נכשלו (הבקשה עוברת לבדיקה עם הערה).
export async function aiParseKvitelEmail(subject: string, text: string): Promise<{ lines: KvitelLineInput[]; flags: (string | null)[]; partial?: boolean } | null> {
  const chunks = splitForAi(text)
  if (!chunks.length) return null
  const head = chunks.length > 1 ? chunks[0].slice(0, AI_CONTEXT_CHARS) : ''
  const results = await Promise.all(chunks.map((chunk, i) => askClaudeJson<{ lines: AiLine[] }>({
    system: AI_SYSTEM,
    prompt: `${AI_RULES}

נושא: ${subject}
${i ? `[תחילת הקוויטל, להקשר בלבד. אל תחלץ ממנה שמות]\n${head}\n[סוף ההקשר]\n\n[חלק ${i + 1} מתוך ${chunks.length}: חלץ את השמות מכאן]\n` : ''}${chunk}`,
    maxTokens: 8000, timeoutMs: 90_000,
  })))
  const ok = results.filter((r): r is { lines: AiLine[] } => !!r && Array.isArray(r.lines))
  if (!ok.length) return null
  const lines: KvitelLineInput[] = []
  const flags: (string | null)[] = []
  for (const l of ok.flatMap(r => r.lines).slice(0, EMAIL_MAX_LINES)) {
    const v = validateLine(l as unknown as Record<string, unknown>, lines.length, { optionalRequest: true })
    if (!v.ok) continue
    lines.push(v.line)
    flags.push(l.sure === false ? 'פענוח AI לא בטוח' : null)
  }
  return { lines, flags, ...(ok.length < chunks.length ? { partial: true } : {}) }
}

// נקרא מ-webhook של Resend לכל מייל קוויטל (ראו detectKvitelEmail). בטוח לקריאה חוזרת (sourceRef = message-id).
// מייל לתיבה k@ נקלט תמיד: בלי שם מפוענח (תמונה, קובץ לא נקרא, כשל AI) הוא נכנס כבקשה "לבדיקה ידנית"
// עם המקור. חריג: תשובה אוטומטית ו"תודה" בלבד.
// קבצים מצורפים (Word, PDF, טקסט) מפוענחים כמו הגוף, והשמות מהגוף ומהקבצים מתאחדים לבקשה אחת.
export interface KvitelEmailMessage {
  messageId: string; fromEmail: string; fromName: string | null; subject: string; text: string
  attachments?: KvitelAttachmentText[]
  // הקלטה מצורפת (שאלון טלפוני). מייל עם הקלטה נקלט לבדיקה גם כשלא נמצא בו שם, כי השם בהקלטה.
  recordingUrl?: string | null
  // תמלול ההקלטה ב-ElevenLabs. undefined = עוד לא תומלל (handleKvitelEmail מתמלל), null = התמלול נכשל.
  // ⚠️ השמות בשאלון נלקחים רק מהתמלול הזה, ולא מ"שם:" שבגוף המייל: זה התמלול של ידע פון,
  // והוא שגוי כמעט תמיד ("סיפור אהבה סגול", "שואב אבק" במקום שם).
  transcript?: string | null
  // המייל הגיע לתיבה k@: גם בלי שם מפוענח הוא נקלט כבקשה לבדיקה ידנית (חוץ מתשובה אוטומטית ו"תודה")
  mailbox?: boolean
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

  const d = await decodeKvitelEmail(await withRecordingTranscript(db, m))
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
  const d = await decodeKvitelEmail(await withRecordingTranscript(db, m))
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

// תמלול ההקלטה ב-ElevenLabs לפני הפענוח, פעם אחת לכל מייל. כשל = null, והמייל נקלט לבדיקה בלי שמות.
// ⚠️ import דינמי: kvitelTranscribe מייבא את הקובץ הזה.
const INGEST_TRANSCRIBE_MS = 60_000
async function withRecordingTranscript(db: SupabaseClient, m: KvitelEmailMessage): Promise<KvitelEmailMessage> {
  if (!m.recordingUrl || m.transcript !== undefined) return m
  const { transcribeRecording } = await import('@/lib/kvitelTranscribe')
  const res = await transcribeRecording(db, m.recordingUrl, INGEST_TRANSCRIBE_MS).catch(() => ({ error: 'exception' }))
  if ('error' in res) console.error('[kvitel-email] תמלול ההקלטה נכשל:', m.messageId, res.error)
  return { ...m, transcript: 'text' in res ? res.text : null }
}

const TRANSCRIBED_FLAG = 'מתמלול ElevenLabs, לבדוק מול ההקלטה'

/** שמות מתוך תמלול: תבנית ("פלוני בן פלונית"), ואם לא הכול פוענח, AI. כשל AI: מה שהתבנית מצאה. */
export async function namesFromTranscriptText(text: string, ai = aiParseKvitelEmail): Promise<{ lines: KvitelLineInput[]; flags: (string | null)[] }> {
  const p = parseKvitelEmailText('', text)
  if (p.lines.length && !p.leftover.length) return { lines: p.lines, flags: p.flags }
  const res = await ai('תמלול הקלטה של שאלון טלפוני', text).catch(() => null)
  return res && res.lines.length >= p.lines.length ? res : { lines: p.lines, flags: p.flags }
}

// טלפון המתקשר מגוף המייל של ידע פון ("טלפון: 0556730186"). מזהה את הפונה, כדי שלא כל השאלונים
// יתאחדו לפונה אחד (noreply@yeda-phone). מספר מחו"ל נשמר כמו שהוא.
function questionnairePhone(text: string): string | null {
  const raw = /^\s*טלפון:\s*([+\d][\d\s-]{6,20})\s*$/m.exec(text)?.[1] ?? ''
  const digits = raw.replace(/\D/g, '')
  return normalizePhone(digits) ?? (/^\d{9,15}$/.test(digits) ? digits : null)
}

// שאלון טלפוני (מייל של ידע פון עם הקלטה): השמות רק מתמלול ElevenLabs של ההקלטה, וכל שורה לבדיקה מולה.
// "שם:" שבגוף המייל הוא התמלול של ידע פון, ושם לא מחפשים שמות.
async function decodeQuestionnaire(m: KvitelEmailMessage, recordingUrl: string): Promise<KvitelSubmission> {
  const transcript = (m.transcript ?? '').trim()
  const parsed = transcript ? await namesFromTranscriptText(transcript) : { lines: [], flags: [] }
  const lines = parsed.lines.slice(0, EMAIL_MAX_LINES)
  const note = m.transcript === null || m.transcript === undefined
    ? 'התמלול ב-ElevenLabs נכשל: יש להאזין להקלטה ולתמלל שוב (כפתור "תמלול") או להקליד את השם'
    : !transcript ? 'לא נשמע דיבור בהקלטה: יש להאזין ולהקליד את השם'
    : lines.length ? `השמות מתמלול ElevenLabs, יש לבדוק מול ההקלטה`
    : 'לא זוהה שם בתמלול: יש להאזין להקלטה ולהקליד את השם'
  const phone = questionnairePhone(m.text)
  const base = `${m.subject}\n\n${m.text}`.slice(0, MAX_TEXT)
  return {
    channel: 'email', status: 'review',
    phone, email: phone ? null : m.fromEmail, contactName: m.fromName,
    lines, lineFlags: lines.map((_, i) => [TRANSCRIBED_FLAG, parsed.flags[i]].filter(Boolean).join(' · ')),
    recordingUrl,
    rawText: withTranscript(base, 'email', transcript || null),
    sourceRef: m.messageId,
    note: `${KVITEL_KIND_PREFIX}${KVITEL_KIND_LABEL.phone} · ${note}`,
  }
}

// הפענוח עצמו: תבנית, ו-AI כשהתבנית לא מצאה או השאירה שורות. null = לא נמצא אף שם.
async function decodeKvitelEmail(m: KvitelEmailMessage): Promise<KvitelSubmission | null> {
  // הפונה הוא מי שכתב לתיבה הישנה, לא התיבה עצמה: אחרת כל הבקשות שהועברו נרשמות על פונה אחד
  const orig = originalSender(m.fromEmail, m.text)
  if (orig) m = { ...m, fromEmail: orig.email, fromName: orig.name }
  m = { ...m, subject: decodeEntities(m.subject), text: stripYedaPhoneNoise(decodeEntities(m.text)) }
  if (m.recordingUrl) return decodeQuestionnaire(m, m.recordingUrl)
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
    else if (ai.lines.length >= parsed.lines.length) {
      parsed = ai; note = `פוענח ${from} ב-AI`
      // חלק מהמקטעים נכשל: 'נשארו' מעביר את הבקשה לבדיקה
      if (ai.partial) note += ' · נשארו חלקים שה-AI לא פענח — יש לבדוק את המקור'
    }
    else if (all.leftover.length) note = `נשארו ${all.leftover.length} שורות שלא פוענחו — יש לבדוק את המקור`
    if (!ai && all.leftover.length) note = `נשארו ${all.leftover.length} שורות שלא פוענחו (ה-AI נכשל) — יש לבדוק את המקור`
  }
  // תמונה קטנה (לוגו בחתימה) לא נחשבת כשיש שמות; בלי שמות כל קובץ שלא נקרא נרשם.
  const unread = (m.unreadFiles ?? []).filter(f => !parsed.lines.length || !f.smallImage)
  const unreadList = unread.map(f => f.filename).join(', ')
  let manual = false
  let auto = false
  if (!parsed.lines.length) {
    if (!m.mailbox) return null
    // תשובה אוטומטית לא נעלמת: נקלטת כבקשה מבוטלת עם המקור, כדי שיהיה אפשר לראות שהגיעה
    auto = isAutoReplyMail({ subject: m.subject, text: m.text, fromEmail: m.fromEmail, hasFiles: !!unread.length })
    if (!auto && !aiFailed) console.log('[kvitel-email] לא נמצאו שמות, נקלט לבדיקה ידנית:', m.messageId)
    manual = true
    note = auto ? 'תשובה אוטומטית או "תודה" בלבד, לא נדרש טיפול'
      : `${MANUAL_REVIEW_NOTE}: ${aiFailed ? 'ה-AI נכשל בפענוח המייל' : 'לא זוהו שמות במייל'}${unread.length ? `, קבצים שלא נקראו: ${unreadList}` : ''}. יש לקרוא את המקור`
  } else if (unread.length) note = `${note} · קבצים שלא נקראו: ${unreadList}`
  // יותר שמות ממה שנכנס לבקשה אחת: לא נבלעים בשקט, הבקשה עוברת לבדיקה.
  const truncated = found > EMAIL_MAX_LINES
  if (truncated) note = `נמצאו ${found} שמות, נקלטו ${EMAIL_MAX_LINES} הראשונים — יש לבדוק את המקור`

  const bodyNames = parseKvitelEmailText(m.subject, m.text).lines.length
  const kind = classifyKvitelMail({
    names: parsed.lines.length, hasRecording: false, hasFiles: !!(m.unreadFiles?.length || files.length), auto,
    fromFile: !bodyNames && files.length > 0 && parsed.lines.length > 0,
  })
  note = `${KVITEL_KIND_PREFIX}${KVITEL_KIND_LABEL[kind]} · ${note}`

  return {
    channel: 'email',
    // שורות שלא פוענחו → כל הבקשה לבדיקה, גם אם הסוכן לא סימן דבר.
    status: auto ? 'cancelled'
      : manual || note.includes('נשארו') || truncated || unread.length ? 'review' : undefined,
    email: m.fromEmail, contactName: m.fromName,
    lines: parsed.lines, lineFlags: parsed.flags,
    rawText: manual
      ? `${m.subject}\nמאת: ${m.fromName ? `${m.fromName} ` : ''}<${m.fromEmail}>\n\n${fullText}${unread.length ? `\n\n[קבצים שלא נקראו]\n${unread.map(f => `${f.filename}${f.url ? ` ${f.url}` : ''}`).join('\n')}` : ''}`.slice(0, MAX_TEXT)
      : `${m.subject}\n\n${fullText}`.slice(0, MAX_TEXT),
    sourceRef: m.messageId, note,
  }
}
