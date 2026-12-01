'use client'
import { useState } from 'react'
import { Mail } from 'lucide-react'
import { requestErrorMessage } from '@/lib/lineageFaultNotice'
import { FIX_SENDERS, splitBold, plainReply } from '@/lib/lineageFixSenders'
import { announceFixMailSent } from './LineageFixMailSent'

// שליחת מייל התיקון למשפחה — משותף ל"בדוק מצב תיקון" ול"מה התקלה":
// בחירת כתובת שולחת, אישור, ו-POST ל-/api/admin/lineage-fix-status (action: 'email').
// הנוסח, ההערה הקבועה והקישור החדש נבנים בשרת.

export const fixEmailConfirm = (email: string | null, sender: string) =>
  `לשלוח מייל ל-${email} מהכתובת ${sender} עם הסיבה וקישור תיקון חדש?`

/** אישור בתוך הדף (במקום window.confirm שדפדפנים חוסמים בשקט). */
export function FixConfirmBar({ question, yes, onYes, onNo }: { question: string; yes: string; onYes: () => void; onNo: () => void }) {
  return (
    <div role="alertdialog" aria-label="אישור" className="space-y-2 rounded-xl border border-gold bg-sand/60 p-3">
      <p className="text-sm font-bold text-navy-dark">{question}</p>
      <div className="flex gap-2">
        <button type="button" onClick={onYes} className="rounded-xl bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy-dark">{yes}</button>
        <button type="button" onClick={onNo} className="rounded-xl border border-line bg-white px-4 py-2 text-sm font-bold text-navy-dark hover:bg-sand">ביטול</button>
      </div>
    </div>
  )
}

/** שולח, מפעיל את חלונית "המייל נשלח" ומחזיר את כתובת הנמען. זורק שגיאה בעברית. */
export async function sendFixEmail(id: string, sender: string): Promise<string> {
  const r = await fetch('/api/admin/lineage-fix-status', {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, action: 'email', sender }),
  }).catch(() => { throw new Error(requestErrorMessage(0, null)) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(requestErrorMessage(r.status, d))
  announceFixMailSent({
    id, sentTo: d.sentTo, recipientName: d.recipientName ?? '', subject: d.subject ?? '', html: d.html ?? '',
    sender: d.sender ?? sender, expiresAt: d.expiresAt ?? '',
  })
  return d.sentTo
}

export function FixSenderSelect({ id, sender, onSender, disabled }: {
  id: string; sender: string; onSender: (v: string) => void; disabled?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <label htmlFor={id} className="font-medium text-navy-dark">שליחה מהכתובת:</label>
      <select id={id} value={sender} onChange={e => onSender(e.target.value)} disabled={disabled} dir="ltr"
        className="max-w-full rounded-lg border border-line bg-white px-2 py-1.5 text-sm focus:border-navy focus:outline-none">
        {FIX_SENDERS.map(s => <option key={s.email} value={s.email}>{s.email} ({s.label})</option>)}
      </select>
    </div>
  )
}

/** בלוק שליחה מלא (בחירת שולח + כפתור + הודעה), לחלונית "מה התקלה". */
export default function LineageFixEmailSend({ beneficiaryId, email, sender, onSender }: {
  beneficiaryId: string; email: string | null; sender: string; onSender: (v: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [asking, setAsking] = useState(false)
  const send = async () => {
    setAsking(false); setBusy(true); setNotice('')
    try { setNotice(`המייל נשלח ל-${await sendFixEmail(beneficiaryId, sender)}.`) }
    catch (e) { setNotice((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <section className="space-y-3 border-t border-line pt-4">
      <FixSenderSelect id={`fault-sender-${beneficiaryId}`} sender={sender} onSender={onSender} disabled={busy} />
      <button type="button" disabled={busy || !email || asking} onClick={() => { setNotice(''); setAsking(true) }}
        className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy-dark disabled:opacity-50">
        <Mail size={15} /> {busy ? 'שולח…' : 'שלח למשפחה במייל'}
      </button>
      {asking && <FixConfirmBar question={fixEmailConfirm(email, sender)} yes="אישור ושליחה" onYes={send} onNo={() => setAsking(false)} />}
      <p className="text-xs text-slate-600">
        {email ? `יישלח ל-${email} עם הנוסח שלמעלה וקישור תיקון חדש ל-30 יום.` : 'אין כתובת מייל בתיק, אפשר להעתיק את הנוסח.'}
      </p>
      {notice && <p className="rounded-lg bg-sand/60 p-3 text-sm font-medium text-navy-dark" role="status">{notice}</p>}
    </section>
  )
}

/** נוסח המענה כשורות, עם המשפט המודגש (סימון **) מוצג בהדגשה. */
export function FixReplyBody({ text }: { text: string }) {
  return (
    <>
      {text.split('\n').map((line, i) => (
        <span key={i} className="block">
          {splitBold(line).map((p, j) => (p.bold ? <strong key={j} className="font-extrabold text-ink">{p.text}</strong> : p.text))}
          {!line && ' '}
        </span>
      ))}
    </>
  )
}

/** העתקה: HTML עם הדגשה + טקסט רגיל בלי סימונים. נופל לטקסט רגיל אם הדפדפן לא תומך. */
export async function copyFixReply(text: string): Promise<void> {
  const plain = plainReply(text)
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const html = `<div dir="rtl">${text.split('\n').map(l => `<p>${splitBold(l).map(p => (p.bold ? `<strong>${esc(p.text)}</strong>` : esc(p.text))).join('')}</p>`).join('')}</div>`
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      })])
      return
    } catch { /* ממשיכים לטקסט רגיל */ }
  }
  await navigator.clipboard.writeText(plain)
}
