import Anthropic from '@anthropic-ai/sdk'

// ─────────────────────────────────────────────────────────────────────────────
// קריאה ל-Claude עבור מחלקת הקוויטלאך (פענוח מייל, בדיקת בקשות).
// ההרשאה נקראת מהסביבה ע"י ה-SDK עצמו, כמו בשאר הקריאות במערכת.
//
// ⚠️ נכשל-שקט: כשה-AI לא מוגדר, בתקלה, בפסק זמן או בתשובה שאינה JSON — מחזיר
// null, וכל קורא חייב להתנהג נכון גם כך (בקשה ל"לבדיקה" במקום אישור אוטומטי).
// ─────────────────────────────────────────────────────────────────────────────

const MODEL = 'claude-sonnet-5-5'
const FAST_MODEL = 'claude-haiku-5-5'

export async function askClaudeJson<T>(o: { system: string; prompt: string; maxTokens?: number; timeoutMs?: number; fast?: boolean }): Promise<T | null> {
  try {
    const client = new Anthropic({ timeout: o.timeoutMs ?? 20_000, maxRetries: 0 })
    const msg = await client.messages.create({
      model: o.fast ? FAST_MODEL : MODEL,
      max_tokens: o.maxTokens ?? 1500,
      system: o.system,
      messages: [{ role: 'user', content: o.prompt }],
    })
    const text = msg.content.map(b => (b.type === 'text' ? b.text : '')).join('')
    const start = text.indexOf('{'), end = text.lastIndexOf('}')
    return start >= 0 && end > start ? (JSON.parse(text.slice(start, end + 1)) as T) : null
  } catch (e) {
    console.error('[kvitel-ai] failed:', e instanceof Error ? e.message : e)
    return null
  }
}

// סוגי התמונה ש-Claude קורא. קובץ אחר (heic, tiff) לא נשלח.
const IMAGE_TYPES: Record<string, 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp'> = {
  'image/jpeg': 'image/jpeg', 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg',
  'image/png': 'image/png', 'image/gif': 'image/gif', 'image/webp': 'image/webp',
}
const IMAGE_EXT: Record<string, keyof typeof IMAGE_TYPES> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }

export function claudeImageType(filename: string, mimeType: string) {
  const mt = mimeType.toLowerCase().split(';')[0].trim()
  return IMAGE_TYPES[mt] ?? IMAGE_TYPES[IMAGE_EXT[filename.toLowerCase().split('.').pop() ?? ''] ?? '']
}

// העתקת הטקסט מקובץ PDF או מתמונה (צילום או סריקה של קוויטל, גם בכתב יד), שורה אחר שורה.
// pdfjs מדביק מילים בחלק מקובצי ה-PDF העבריים ("אברהםמרדכיבןשרה") ולא קורא סריקה ותמונה בכלל,
// ולכן Claude קורא את הקובץ עצמו. הפלט הוא טקסט רגיל, שעובר אחר כך את אותו פענוח שמות של גוף המייל.
// null = כשל (בלי מפתח, פסק זמן, סוג לא נתמך): הקורא נופל לחילוץ הרגיל או מסמן את הקובץ "לא נקרא".
export async function claudeFileText(f: { filename: string; mimeType: string; buffer: Buffer; timeoutMs?: number }): Promise<string | null> {
  const isPdf = f.filename.toLowerCase().endsWith('.pdf') || f.mimeType.toLowerCase().includes('pdf')
  const image = isPdf ? undefined : claudeImageType(f.filename, f.mimeType)
  if (!isPdf && !image) return null
  const data = f.buffer.toString('base64')
  try {
    const client = new Anthropic({ timeout: f.timeoutMs ?? 60_000, maxRetries: 0 })
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 8000,
      system: 'אתה מעתיק טקסט מקבצים שנשלחים לתיבת קוויטלאך (שמות לתפילה על ציון צדיק). העתק בדיוק את מה שכתוב, בלי לתקן כתיב, בלי לתרגם ובלי להוסיף דבר.',
      messages: [{
        role: 'user',
        content: [
          isPdf
            ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
            : { type: 'image', source: { type: 'base64', media_type: image!, data } },
          { type: 'text', text: 'העתק את כל הטקסט שבקובץ, בעברית או ביידיש כפי שנכתב, שורה אחר שורה ובסדר הקריאה. הפרד בין מילים ברווח. כל אדם ברשימה בשורה משלו כשכך נכתב. טבלה: כל שורה בטבלה בשורה אחת, התאים מופרדים ברווח. אם אין בקובץ טקסט, החזר ריק. החזר את הטקסט בלבד, בלי הקדמה ובלי הסבר.' },
        ],
      }],
    })
    return msg.content.map(b => (b.type === 'text' ? b.text : '')).join('').trim()
  } catch (e) {
    console.error('[kvitel-ai] file read failed:', f.filename, e instanceof Error ? e.message : e)
    return null
  }
}
