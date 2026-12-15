import JSZip from 'jszip'
import { storagePath } from '@/lib/docUrl'
import { claudeFileText, claudeImageType } from '@/lib/kvitelAi'

// ─────────────────────────────────────────────────────────────────────────────
// חילוץ טקסט מקבצים שמצורפים למייל קוויטל (Word, PDF, תמונה, טקסט), כדי שהשמות שבהם
// יעברו לאותו פענוח של גוף המייל (parseKvitelEmailText).
// PDF ותמונה (צילום או סריקה, גם בכתב יד) נקראים ב-Claude (claudeFileText). PDF נופל ל-pdfjs
// כשה-AI נכשל. קובץ מסוג אחר (doc/xls ישן) מדולג ונרשם "לא נקרא".
// ─────────────────────────────────────────────────────────────────────────────

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024

export interface KvitelAttachmentFile { filename: string; mimeType: string; buffer: Buffer }
export interface KvitelAttachmentText { filename: string; text: string }
// קובץ מצורף שלא נקרא (תמונה, doc/xls ישן, גדול מדי, או שהקריאה נכשלה): הצוות פותח אותו במקור.
// smallImage: תמונה קטנה (לוגו בחתימה), לא נחשבת כשיש שמות במייל.
export interface UnreadAttachment { filename: string; url?: string | null; smallImage?: boolean }

const SMALL_IMAGE_BYTES = 30 * 1024
const isAudioFile = (f: { filename?: string | null; mimeType?: string | null }) =>
  (f.mimeType ?? '').toLowerCase().startsWith('audio/') || /\.(wav|mp3|m4a|ogg|amr)$/i.test(f.filename ?? '')

// כל קובץ שלא הניב טקסט (ולא הקלטה, שנשמרת בנפרד) נרשם כ"לא נקרא", עם הכתובת אם נשמר.
export function unreadAttachments(
  files: { filename?: string | null; mimeType?: string | null; url?: string | null; size?: number | null }[],
  read: KvitelAttachmentText[],
): UnreadAttachment[] {
  const readNames = new Set(read.map(r => r.filename))
  return files.filter(f => !isAudioFile(f) && !readNames.has(f.filename ?? '')).map(f => ({
    filename: f.filename || 'ללא שם',
    url: f.url ?? null,
    smallImage: (f.mimeType ?? '').toLowerCase().startsWith('image/') && (f.size ?? 0) < SMALL_IMAGE_BYTES,
  }))
}

type Kind = 'docx' | 'pdf' | 'text' | 'image'

export function attachmentKind(filename: string, mimeType: string): Kind | null {
  const ext = filename.toLowerCase().split('.').pop() ?? ''
  const mt = mimeType.toLowerCase()
  if (ext === 'docx' || mt.includes('wordprocessingml')) return 'docx'
  if (ext === 'pdf' || mt === 'application/pdf') return 'pdf'
  if (ext === 'txt' || mt.startsWith('text/plain')) return 'text'
  if (claudeImageType(filename, mimeType)) return 'image'
  return null
}

// תמונה קטנה מזה היא כמעט תמיד לוגו או חתימה (image001.png), ולא נשלחת לקריאה.
const MIN_IMAGE_BYTES = 15 * 1024
// תקרה לקבצים שנקראים ב-AI במייל אחד, כדי שמייל עם עשרות תמונות לא יתקע את הקליטה.
const MAX_AI_FILES = 6

// הקלטה מצורפת (השאלון הטלפוני של ידע פון שולח WAV): הכתובת הציבורית שלה נשמרת בבקשה,
// כדי שהצוות יאזין לשם מהמסך, כי התמלול האוטומטי שלהם שגוי או ריק לעיתים קרובות.
export function audioAttachmentUrl(files: { filename?: string | null; mimeType?: string | null; url?: string | null }[]): string | null {
  const isAudio = (f: { filename?: string | null; mimeType?: string | null }) =>
    (f.mimeType ?? '').toLowerCase().startsWith('audio/') || /\.(wav|mp3|m4a|ogg|amr)$/i.test(f.filename ?? '')
  return files.find(f => f.url && isAudio(f))?.url ?? null
}

const unescapeXml = (s: string) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, '&')

// פסקה ושורה בטבלה הן שורה. תא בטבלה מופרד ברווח, כדי ש"משה | בן | שרה" יהיה "משה בן שרה".
export async function docxText(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer)
  const xml = await zip.file('word/document.xml')?.async('string')
  if (!xml) return ''
  return unescapeXml(xml
    .replace(/<w:tab\/>/g, ' ')
    .replace(/<w:br[^>]*\/>/g, '\n')
    // הפסקה האחרונה בתא לא שוברת שורה: התאים של שורה בטבלה נשארים באותה שורה
    .replace(/<\/w:p>\s*<\/w:tc>/g, '</w:tc>')
    .replace(/<\/w:tc>/g, ' ')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).join('\n')
}

async function pdfText(buffer: Buffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: false }).promise
  const out: string[] = []
  for (let p = 1; p <= Math.min(doc.numPages, 20); p++) {
    const items = (await (await doc.getPage(p)).getTextContent()).items as { str?: string; hasEOL?: boolean }[]
    out.push(items.map(i => (i.str ?? '') + (i.hasEOL ? '\n' : '')).join(''))
  }
  return out.join('\n')
}

type StoredFile = { filename?: string | null; mimeType?: string | null; url?: string | null; size?: number | null }
type StorageReader = { storage: { from(bucket: string): { download(path: string): PromiseLike<{ data: Blob | null; error: unknown }> } } }

// קליטה מחדש של מייל שמור (סנכרון במסך): הקבצים נמשכים מהדלי documents, שבו ה-webhook שמר אותם,
// ועוברים את אותו חילוץ טקסט. כך נקלט גם מייל שהגיע לפני שהקליטה קראה קבצים מצורפים.
export async function storedAttachmentTexts(db: StorageReader, files: StoredFile[]): Promise<KvitelAttachmentText[]> {
  const read: KvitelAttachmentFile[] = []
  for (const f of files) {
    const filename = f.filename ?? '', mimeType = f.mimeType ?? ''
    const kind = attachmentKind(filename, mimeType)
    if (!f.url || !kind || (f.size ?? 0) > MAX_ATTACHMENT_BYTES) continue
    if (kind === 'image' && f.size != null && f.size < MIN_IMAGE_BYTES) continue
    const { data, error } = await db.storage.from('documents').download(storagePath(f.url))
    if (error || !data) { console.error('[kvitel-email] הורדת קובץ מצורף נכשלה:', filename); continue }
    read.push({ filename, mimeType, buffer: Buffer.from(await data.arrayBuffer()) })
  }
  return extractAttachmentTexts(read)
}

/** טקסט מכל קובץ שאפשר לקרוא. קובץ שנכשל נרשם ביומן ומדולג, בלי להפיל את הקליטה. */
// הקבצים נקראים במקביל (קריאת AI לוקחת כמה שניות לקובץ), והסדר שלהם נשמר.
export async function extractAttachmentTexts(files: KvitelAttachmentFile[], readFile = claudeFileText): Promise<KvitelAttachmentText[]> {
  let aiBudget = MAX_AI_FILES
  const jobs = files.map(f => {
    const kind = attachmentKind(f.filename, f.mimeType)
    if (!kind || f.buffer.length > MAX_ATTACHMENT_BYTES) return null
    if (kind === 'image' && f.buffer.length < MIN_IMAGE_BYTES) return null
    const ai = (kind === 'pdf' || kind === 'image') && aiBudget-- > 0
    return (async (): Promise<KvitelAttachmentText | null> => {
      try {
        let text = ai ? (await readFile(f)) ?? '' : ''
        if (!text.trim()) {
          text = kind === 'docx' ? await docxText(f.buffer)
            : kind === 'pdf' ? await pdfText(f.buffer)
              : kind === 'text' ? f.buffer.toString('utf8') : ''
        }
        return text.trim() ? { filename: f.filename, text } : null
      } catch (e) {
        console.error('[kvitel-email] קריאת קובץ מצורף נכשלה:', f.filename, e instanceof Error ? e.message : String(e))
        return null
      }
    })()
  })
  const read = await Promise.all(jobs)
  return read.filter((r): r is KvitelAttachmentText => !!r)
}
