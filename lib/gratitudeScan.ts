// ─────────────────────────────────────────────────────────────────────────────
// מכתב ברכה שהגיע כקובץ (PDF סרוק או תמונה).
//
// 🔴 25.12.2026: רק תמונה זוהתה כמכתב סרוק. משפחה שצירפה PDF וכתבה בגוף המייל
// "תודה רבה" קיבלה בחזרה מכתב מעוצב שכל תוכנו "תודה רבה", והמכתב האמיתי אבד.
// בנוסף, מכתב סרוק נשלח לנדיב כבלאנק בלי הסריקה. כאן מרוכז הטיפול בקובץ המקורי.
// ─────────────────────────────────────────────────────────────────────────────
import { PDFDocument } from 'pdf-lib'
import type { SupabaseClient } from '@supabase/supabase-js'
import { storagePath } from './docUrl'
import type { MailAttachment } from './sendMail'

export interface ScanFile { bytes: Uint8Array; mimeType: string }

type AttachmentLike = { filename?: string; mimeType?: string; url?: string }

const isPdf = (a: AttachmentLike) =>
  /^application\/(x-)?pdf/i.test(a.mimeType ?? '') || /\.pdf$/i.test((a.filename ?? '').trim())
const isImage = (a: AttachmentLike) => /^image\//i.test(a.mimeType ?? '')

/** הצרופה שהיא המכתב עצמו. PDF קודם לתמונה — תמונה לצדו היא כמעט תמיד לוגו מחתימה. */
export function pickLetterFile<T extends AttachmentLike>(attachments: T[] | undefined): T | undefined {
  const saved = (attachments ?? []).filter(a => a.url)
  return saved.find(isPdf) ?? saved.find(isImage)
}

/** סוג הקובץ לפי תוכנו — הסיומת וה-mime שמגיעים מלקוחות מייל אינם אמינים. */
export function sniffMime(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  if (Buffer.from(b.subarray(0, 1024)).toString('latin1').includes('%PDF-')) return 'application/pdf'
  return 'application/octet-stream'
}

/** קורא את הקובץ המקורי מהאחסון. זורק אם אינו נגיש — אסור לשלוח דף ריק במקומו. */
export async function loadScanFile(db: SupabaseClient, scanUrl: string): Promise<ScanFile> {
  const { data, error } = await db.storage.from('documents').download(storagePath(scanUrl))
  if (error || !data) throw new Error(`המכתב הסרוק לא נקרא מהאחסון: ${error?.message ?? 'קובץ חסר'}`)
  const bytes = new Uint8Array(await data.arrayBuffer())
  return { bytes, mimeType: sniffMime(bytes) }
}

const A4 = { w: 595.28, h: 841.89, margin: 24 }

/** מוסיף את עמודי המכתב המקורי למסמך. */
export async function appendScan(doc: PDFDocument, file: ScanFile): Promise<void> {
  if (file.mimeType === 'application/pdf') {
    const src = await PDFDocument.load(file.bytes, { ignoreEncryption: true })
    // קובץ מוצפן מועתק כעמודים ריקים בלי שגיאה — עדיף כשל גלוי
    if (src.isEncrypted) throw new Error('המכתב הסרוק נעול ואינו ניתן לצירוף')
    for (const p of await doc.copyPages(src, src.getPageIndices())) doc.addPage(p)
    return
  }
  const img = file.mimeType === 'image/png' ? await doc.embedPng(file.bytes)
    : file.mimeType === 'image/jpeg' ? await doc.embedJpg(file.bytes) : null
  if (!img) throw new Error('סוג הקובץ של המכתב הסרוק אינו נתמך')
  const { width, height } = img.scaleToFit(A4.w - 2 * A4.margin, A4.h - 2 * A4.margin)
  doc.addPage([A4.w, A4.h]).drawImage(img, { x: (A4.w - width) / 2, y: (A4.h - height) / 2, width, height })
}

/** המכתב המקורי כצרופת PDF. PDF נשלח כמות שהוא, בלי עיבוד. */
export async function scanAttachment(file: ScanFile): Promise<MailAttachment> {
  let bytes = file.bytes
  if (file.mimeType !== 'application/pdf') {
    const doc = await PDFDocument.create()
    await appendScan(doc, file)
    bytes = await doc.save()
  }
  return { filename: 'דברי-ברכה.pdf', mimeType: 'application/pdf', contentB64: Buffer.from(bytes).toString('base64') }
}
