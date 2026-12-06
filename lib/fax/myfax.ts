// ─────────────────────────────────────────────────────────────────────────────
// MyFax (www.myfax.co.il) — שליחת פקס ובדיקת מצבו. תיעוד: MyFax-API-Jun-2026.pdf
//
// 🔴 הקובץ נשלח בגוף הבקשה (fileContentBase64) ולא מאוחסן אצל הספק בנתיב קבוע:
//    כך אין סיכון ששתי שליחות במקביל יחליפו שוברים בין משפחות (הסיבה שימות נפסלה).
// ⚠️ פרטי החשבון ב-MYFAX_EMAIL / MYFAX_PASSWORD בלבד. לא נרשמים בלוג ולא מוחזרים בשגיאה.
// ⚠️ forceConfirmSend=false במפורש: אחרת הספק עלול לחכות לאישור במייל לפני כל שליחה.
// ─────────────────────────────────────────────────────────────────────────────

const BASE = 'https://www.myfax.co.il/action'

export function myfaxConfigured(): boolean {
  return !!(process.env.MYFAX_EMAIL?.trim() && process.env.MYFAX_PASSWORD?.trim())
}

/** ערך תגית מתוך XML התשובה. התיעוד מראה גם תגיות סוגרות עם רווחים ("</ FAX_CODE >"). */
export function xmlTag(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<\\s*${tag}\\s*>([\\s\\S]*?)<\\s*/\\s*${tag}\\s*>`, 'i'))
  return m ? m[1].trim() : null
}

async function post(path: string, params: Record<string, string>): Promise<{ ok: true; xml: string } | { ok: false; error: string }> {
  const email = process.env.MYFAX_EMAIL?.trim()
  const password = process.env.MYFAX_PASSWORD?.trim()
  if (!email || !password) return { ok: false, error: 'חשבון MyFax לא מוגדר' }
  try {
    const res = await fetch(`${BASE}/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email, password, resultType: 'XML', ...params }),
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    })
    const xml = await res.text()
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    const code = Number(xmlTag(xml, 'RESPONSE_CODE'))
    if (!Number.isFinite(code) || code < 0) {
      return { ok: false, error: `MyFax: ${xmlTag(xml, 'RESPONSE_TEXT') || 'תשובה לא מוכרת'}` }
    }
    return { ok: true, xml }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) }
  }
}

export async function myfaxSend(input: { to: string; pdfBase64: string; fileName: string }):
  Promise<{ ok: true; faxCode: string } | { ok: false; error: string }> {
  const r = await post('faxUpload.do', {
    faxNumber: input.to,
    fileName: input.fileName.toLowerCase().endsWith('.pdf') ? input.fileName : `${input.fileName}.pdf`,
    fileContentBase64: input.pdfBase64,
    forceConfirmSend: 'false',
  })
  if (!r.ok) return r
  const faxCode = xmlTag(r.xml, 'FAX_CODE')
  if (!faxCode) return { ok: false, error: 'MyFax: לא התקבל קוד פקס' }
  return { ok: true, faxCode }
}

// קודי מצב לפי התיעוד: 9 נשלח · 10 נשלח ונמחק · 2 אין מענה · 3 תפוס · 6 מספר שגוי · 7 כשל בהעברה
const FAIL_TEXT: Record<number, string> = {
  2: 'אין מענה', 3: 'תפוס', 6: 'מספר פקס שגוי', 7: 'כשל בהעברה (אין פקס בצד השני / מכשיר תקול)',
}

export type MyfaxState = { state: 'sent' } | { state: 'in_progress' } | { state: 'failed'; error: string }

export function interpretStatus(status: number, final: boolean): MyfaxState {
  if (status === 9 || status === 10) return { state: 'sent' }
  if (!final) return { state: 'in_progress' }
  return { state: 'failed', error: FAIL_TEXT[status] ?? `מצב ${status}` }
}

export async function myfaxStatus(faxCode: string): Promise<{ ok: true; result: MyfaxState } | { ok: false; error: string }> {
  const r = await post('faxStatus.do?v=1', { faxCode })
  if (!r.ok) return r
  const status = Number(xmlTag(r.xml, 'FAX_STATUS'))
  const finalRaw = (xmlTag(r.xml, 'FINAL_STATUS') ?? '').toLowerCase()
  const final = finalRaw === 'true' || finalRaw === '1'
  if (!Number.isFinite(status)) return { ok: false, error: 'MyFax: מצב לא מוכר' }
  return { ok: true, result: interpretStatus(status, final) }
}
