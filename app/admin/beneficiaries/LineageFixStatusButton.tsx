'use client'
import { useState } from 'react'
import { ClipboardCheck, X, Copy, Check, RefreshCw, Mail, Search } from 'lucide-react'
import { requestErrorMessage } from '@/lib/lineageFaultNotice'
import type { LinkCheck, RecheckPlan } from '@/lib/lineageFixRecheck'
import type { ChainStep } from '@/lib/lineageChainEdit'
import { LineageFaultView, type FaultData } from './LineageFaultButton'
import { FIX_DEFAULT_SENDER, withRecheckNote } from '@/lib/lineageFixSenders'
import { FixConfirmBar, FixSenderSelect, FixReplyBody, copyFixReply, fixEmailConfirm, sendFixEmail } from './LineageFixEmailSend'

// "בדוק מצב תיקון" — מקלידים ת.ז., דרכון או מייל של משפחה שפנתה, ורואים מה היא שמרה
// בקישור התיקון ומתי, באיזה דור זה לא תואם לקובץ המאושר ומה מצופה שם, ונוסח
// מענה. "בדוק שוב" ו"שלח במייל" פועלים רק על התיק הזה ורק אחרי אישור.
// ראו app/api/admin/lineage-fix-status ו-lib/lineageFixRecheck.ts.

type StatusData = FaultData & {
  beneficiaryId: string
  email: string | null
  submission: { at: string; chain: ChainStep[] } | null
  linkCheck: LinkCheck | null
  plan: RecheckPlan
}
type Match = { id: string; id_number: string | null; name: string | null; status: string | null }

const STATUS_HE: Record<string, string> = {
  deep_review: 'בדיקה מעמיקה', pending: 'ממתין לאישור ראשוני', approved: 'מאושר', rejected: 'נדחה',
}
const fmt = (iso: string) => new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })

async function call(url: string, init?: RequestInit) {
  const r = await fetch(url, { cache: 'no-store', ...init }).catch(() => { throw new Error(requestErrorMessage(0, null)) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(requestErrorMessage(r.status, d))
  return d
}

export function LineageFixStatusView({ d, onAction, busy, notice, sender, onSender }: {
  d: StatusData
  onAction: (action: 'recheck' | 'email') => void
  busy: boolean
  notice: string
  sender: string
  onSender: (v: string) => void
}) {
  const [copied, setCopied] = useState(false)
  if (!d.submission || !d.linkCheck) {
    return (
      <>
        <p className="mx-5 mt-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          המשפחה עוד לא שמרה תיקון בקישור. למטה: מה רשום כרגע בעץ מול הקובץ המאושר.
        </p>
        <LineageFaultView d={d} sender={sender} />
        <Actions d={d} onAction={onAction} busy={busy} notice={notice} sender={sender} onSender={onSender} />
      </>
    )
  }
  const c = d.linkCheck
  const copy = async () => {
    try { await copyFixReply(withRecheckNote(d.replyText, sender)); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* דפדפן בלי הרשאה */ }
  }
  return (
    <div className="space-y-5 p-5 text-sm">
      <section className={`rounded-xl border p-4 ${c.ok ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'}`}>
        <p className={`text-base font-bold ${c.ok ? 'text-emerald-800' : 'text-rose-800'}`}>
          {c.ok ? 'התיקון תואם: חמשת הדורות הראשונים נבחרו מהקובץ המאושר' : `התיקון לא תואם בדור ${c.failedGeneration}`}
        </p>
        {c.reason && <p className="mt-1 text-rose-700">{c.reason}</p>}
        <p className="mt-2 text-xs text-slate-600">
          סטטוס התיק: {STATUS_HE[d.family.status ?? ''] ?? d.family.status ?? 'לא ידוע'}
          {d.family.deep_review_reason ? ` · הסיבה שנרשמה: ${d.family.deep_review_reason}` : ''}
        </p>
      </section>

      <section>
        <h3 className="mb-1 font-bold text-navy-dark">מה נשמר בקישור ומתי</h3>
        <p className="mb-2 text-xs text-slate-600">נשמר ב-{fmt(d.submission.at)}</p>
        <table className="w-full border-collapse text-right">
          <thead>
            <tr className="border-b border-line text-xs text-slate-500">
              <th className="py-1.5 pl-2 font-medium">דור</th>
              <th className="py-1.5 pl-2 font-medium">מה המשפחה שמרה</th>
              <th className="py-1.5 font-medium">מול הקובץ המאושר</th>
            </tr>
          </thead>
          <tbody>
            {c.rows.map(r => (
              <tr key={r.generation} className={`border-b border-line/60 align-top ${r.ok === false ? 'bg-rose-50' : ''}`}>
                <td className="py-2 pl-2 tabular-nums text-slate-500">{r.generation}</td>
                <td className="py-2 pl-2">{r.name || <span className="text-slate-400">חסר</span>}</td>
                <td className="py-2">
                  {r.ok === true && <span className="text-emerald-700">תואם</span>}
                  {r.ok === false && (
                    <span className="text-rose-700">
                      {r.expected.length ? `מצופה: ${r.expected.join(' / ')}` : 'אין שם מתאים בקובץ במקום הזה'}
                    </span>
                  )}
                  {r.ok === null && <span className="text-slate-400">{r.generation === 1 ? 'השורש' : 'לא נבדק'}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {d.submission.chain.length > c.rows.length && (
          <p className="mt-2 text-xs text-slate-600">
            המשך השרשרת: {d.submission.chain.slice(c.rows.length).map(e => `${e.generation}. ${e.name}`).join(' ← ')}
          </p>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-bold text-navy-dark">נוסח למענה</h3>
          <button type="button" onClick={copy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-bold text-navy-dark hover:bg-sand">
            {copied ? <><Check size={14} /> הועתק</> : <><Copy size={14} /> העתקה</>}
          </button>
        </div>
        <pre dir="rtl" className="whitespace-pre-wrap rounded-lg border border-line bg-sand/40 p-3 font-sans text-sm"><FixReplyBody text={withRecheckNote(d.replyText, sender)} /></pre>
      </section>

      <Actions d={d} onAction={onAction} busy={busy} notice={notice} sender={sender} onSender={onSender} inline />
    </div>
  )
}

function Actions({ d, onAction, busy, notice, sender, onSender, inline }: {
  d: StatusData; onAction: (a: 'recheck' | 'email') => void; busy: boolean; notice: string
  sender: string; onSender: (v: string) => void; inline?: boolean
}) {
  const recheckHint = d.plan.kind === 'apply'
    ? 'יחיל את התיקון ויעביר לממתין לאישור ראשוני'
    : d.plan.kind === 'reason' ? 'התיק יישאר בבדיקה מעמיקה, והסיבה תתעדכן לדור שנכשל' : d.plan.why
  return (
    <section className={`space-y-3 border-t border-line pt-4 ${inline ? '' : 'mx-5 mb-5'}`}>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || d.plan.kind === 'none'} onClick={() => onAction('recheck')}
          className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy-dark disabled:opacity-50">
          <RefreshCw size={15} /> בדוק שוב והחל
        </button>
        <button type="button" disabled={busy || !d.email} onClick={() => onAction('email')}
          className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-4 py-2 text-sm font-bold text-navy-dark hover:bg-sand disabled:opacity-50">
          <Mail size={15} /> שלח למשפחה במייל
        </button>
      </div>
      <FixSenderSelect id="fix-sender" sender={sender} onSender={onSender} disabled={busy} />
      <p className="text-xs text-slate-600">
        בדיקה מחדש: {recheckHint}.{' '}
        {d.email ? `המייל יישלח ל-${d.email} מהכתובת ${sender} עם הנוסח שלמעלה וקישור תיקון חדש ל-30 יום.` : 'אין כתובת מייל בתיק, אפשר להעתיק את הנוסח.'}
      </p>
      {notice && <p className="rounded-lg bg-sand/60 p-3 text-sm font-medium text-navy-dark" role="status">{notice}</p>}
    </section>
  )
}

export default function LineageFixStatusButton() {
  const [open, setOpen] = useState(false)
  const [doc, setDoc] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [notice, setNotice] = useState('')
  const [matches, setMatches] = useState<Match[] | null>(null)
  const [data, setData] = useState<StatusData | null>(null)
  const [sender, setSender] = useState(FIX_DEFAULT_SENDER)

  const load = async (qs: string) => {
    setErr(''); setNotice(''); setData(null); setMatches(null); setBusy(true)
    try {
      const d = await call(`/api/admin/lineage-fix-status?${qs}`)
      if (d.matches) setMatches(d.matches); else setData(d)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  const [pending, setPending] = useState<'recheck' | 'email' | null>(null)
  const ask = (action: 'recheck' | 'email') => {
    if (action === 'email' && !data?.email) { setNotice('אין כתובת מייל בתיק, אי אפשר לשלוח.'); return }
    setNotice(''); setPending(action)
  }
  const act = async (action: 'recheck' | 'email') => {
    if (!data) return
    setPending(null)
    setBusy(true); setNotice('')
    try {
      const msg = action === 'email'
        ? `המייל נשלח ל-${await sendFixEmail(data.beneficiaryId, sender)}.`
        : (await call('/api/admin/lineage-fix-status', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: data.beneficiaryId, action, sender }),
        })).message
      const fresh = await call(`/api/admin/lineage-fix-status?id=${encodeURIComponent(data.beneficiaryId)}`)
      setData(fresh); setNotice(msg)
      // אחרי שליחה חלונית "המייל נשלח" קופצת, ובסיומה חוזרים לטבלה
      if (action === 'email') setOpen(false)
    } catch (e) { setNotice((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-sm font-bold text-navy-dark hover:bg-sand transition-colors">
        <ClipboardCheck size={15} /> בדוק מצב תיקון
      </button>

      {open && (
        <div className="dlg-backdrop" onClick={() => { if (!busy) setOpen(false) }}>
          <div dir="rtl" onClick={e => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="bg-navy px-5 py-4 text-white flex items-start gap-3">
              <ClipboardCheck size={20} className="flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="font-bold text-base">בדוק מצב תיקון{data?.family.name ? ` — ${data.family.name}` : ''}</p>
                <p className="text-gold-soft text-xs mt-1">מה המשפחה שמרה בקישור, ומה צריך לענות לה.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="סגירה" className="text-white/80 hover:text-white"><X size={18} /></button>
            </div>

            <form className="flex gap-2 border-b border-line p-5"
              onSubmit={e => { e.preventDefault(); if (doc.trim()) load(`doc=${encodeURIComponent(doc.trim())}`) }}>
              <label htmlFor="fix-doc" className="sr-only">תעודת זהות, דרכון או מייל</label>
              <input id="fix-doc" value={doc} onChange={e => setDoc(e.target.value)} inputMode="text" autoFocus
                placeholder="תעודת זהות, דרכון (גם של בן או בת הזוג) או מייל"
                className="min-w-0 flex-1 rounded-xl border border-line px-3 py-2 text-sm focus:border-navy focus:outline-none" />
              <button type="submit" disabled={busy || !doc.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy-dark disabled:opacity-50">
                <Search size={15} /> בדוק
              </button>
            </form>

            {busy && !data && <p className="p-5 text-slate-500">בודק…</p>}
            {err && <p className="p-5 text-rose-700">{err}</p>}
            {matches && (
              <div className="p-5 text-sm">
                <p className="mb-2 font-bold text-navy-dark">נמצאו כמה תיקים שמתאימים לחיפוש. בחרו תיק:</p>
                <ul className="space-y-2">
                  {matches.map(m => (
                    <li key={m.id}>
                      <button type="button" onClick={() => load(`id=${encodeURIComponent(m.id)}`)}
                        className="w-full rounded-lg border border-line p-3 text-right hover:bg-sand">
                        <span className="font-bold">{m.name}</span>
                        <span className="text-slate-500"> · {m.id_number} · {STATUS_HE[m.status ?? ''] ?? m.status}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {data && <LineageFixStatusView d={data} onAction={ask} busy={busy} notice={notice} sender={sender} onSender={setSender} />}
            {data && pending && (
              <FixConfirmBar
                question={pending === 'email' ? fixEmailConfirm(data.email, sender) : 'לבדוק שוב את התיקון ולעדכן את התיק לפי התוצאה?'}
                yes={pending === 'email' ? 'אישור ושליחה' : 'אישור'} onYes={() => act(pending)} onNo={() => setPending(null)} />
            )}
          </div>
        </div>
      )}
    </>
  )
}
