'use client'
import { useState } from 'react'
import { SearchCheck, X, Copy, Check } from 'lucide-react'
import { requestErrorMessage } from '@/lib/lineageFaultNotice'
import type { FaultExplanation } from '@/lib/lineageFaultExplain'
import { FIX_DEFAULT_SENDER, withRecheckNote } from '@/lib/lineageFixSenders'
import LineageFixEmailSend, { FixReplyBody, copyFixReply } from './LineageFixEmailSend'
import { ROW_ACTION_BTN } from './rowActionStyle'

// "מה התקלה" — למשפחה שעונה "מילאנו, הכול תקין": באיזה דור השרשרת נשברת, מה
// כתוב בעץ מול הקובץ המאושר, מה המשפחה כבר ענתה בקישור, ונוסח מענה שאפשר
// לשלוח ישירות במייל (אותו נוסח ואותה שליחה כמו ב"בדוק מצב תיקון").
// ראו lib/lineageFaultExplain.ts ו-app/api/admin/lineage-fix-status.
export type FaultData = FaultExplanation & {
  family: { id_number: string | null; name: string | null; status: string | null; deep_review_reason: string | null }
}
type FaultStatus = FaultData & { beneficiaryId: string; email: string | null }

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : ''

/** sender: כשיש — הנוסח מוצג עם ההערה הקבועה, בדיוק כמו במייל. */
export function LineageFaultView({ d, sender }: { d: FaultData; sender?: string }) {
  const [copied, setCopied] = useState(false)
  const reply = sender ? withRecheckNote(d.replyText, sender) : d.replyText
  const copy = async () => {
    try { await copyFixReply(reply); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* דפדפן בלי הרשאה */ }
  }
  const bad = d.rows.find(r => r.ok === false)
  const last = d.answers[0]
  return (
    <div className="space-y-5 p-5 text-sm">
      {/* העיקר: איזה דור, מה בעץ ומה בקובץ המאושר */}
      <section className={`rounded-xl border p-4 ${d.ok ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'}`}>
        <p className={`text-base font-bold ${d.ok ? 'text-emerald-800' : 'text-rose-800'}`}>
          {d.ok ? 'תקין כעת מול הקובץ המאושר' : d.failedGeneration != null ? `התקלה בדור ${d.failedGeneration}` : d.label}
        </p>
        {bad && (
          <dl className="mt-2 space-y-1 leading-relaxed">
            <div><dt className="inline font-medium text-slate-600">בעץ: </dt><dd className="inline">{bad.name || (bad.isFamily ? 'המשפחה עצמה' : 'חסר')}</dd></div>
            <div>
              <dt className="inline font-medium text-slate-600">בקובץ המאושר: </dt>
              <dd className="inline text-rose-800">
                {bad.isFamily ? 'המשפחה לא יכולה לשבת בתוך חמשת הדורות' : bad.expected.length ? bad.expected.join(' · ') : 'אין שם מתאים במקום הזה'}
              </dd>
            </div>
          </dl>
        )}
        {d.family.deep_review_reason && (
          <details className="mt-2 text-xs text-slate-600">
            <summary className="cursor-pointer select-none">הסיבה שנרשמה בתיק</summary>
            <p className="mt-1 leading-relaxed">{d.family.deep_review_reason}</p>
          </details>
        )}
      </section>

      <ol className="divide-y divide-line/60 rounded-xl border border-line">
        {d.rows.map(r => (
          <li key={r.generation} className={`flex items-start gap-3 px-3 py-2 ${r.ok === false ? 'bg-rose-50' : ''}`}>
            <span className="w-4 shrink-0 tabular-nums text-slate-500">{r.generation}</span>
            <span className="min-w-0 flex-1">
              {r.name || <span className="text-slate-400">{r.isFamily ? 'המשפחה עצמה' : 'חסר'}</span>}
            </span>
            <span className={`shrink-0 text-xs ${r.ok === true ? 'text-emerald-700' : r.ok === false ? 'font-bold text-rose-700' : 'text-slate-400'}`}>
              {r.ok === true ? 'תואם' : r.ok === false ? 'לא תואם' : r.generation === 1 ? 'השורש' : 'לא נבדק'}
            </span>
          </li>
        ))}
      </ol>

      <section>
        <h3 className="mb-1 font-bold text-navy-dark">מה נענה בקישור</h3>
        <p className="text-xs text-slate-600">
          {d.link ? `קישור נשלח · ${d.link.opened ? 'נפתח' : 'לא נפתח'}${d.link.expired ? ' · פג תוקף' : ''}` : 'לא נשלח קישור תיקון'}
          {last ? ` · תשובה אחרונה ${fmt(last.at)}` : ' · אין תשובות'}
          {d.answers.length > 1 ? ` (מתוך ${d.answers.length})` : ''}
        </p>
        {last && (last.text || last.chain.length > 0) && (
          <div className="mt-2 rounded-lg border border-line p-3">
            {last.text && <p className="whitespace-pre-wrap">{last.text}</p>}
            {last.chain.length > 0 && (
              <p className="mt-1 text-xs text-slate-600">{last.chain.map(e => `${e.generation}. ${e.name}`).join(' ← ')}</p>
            )}
          </div>
        )}
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="font-bold text-navy-dark">נוסח למענה</h3>
          <button type="button" onClick={copy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-bold text-navy-dark hover:bg-sand">
            {copied ? <><Check size={14} /> הועתק</> : <><Copy size={14} /> העתקה</>}
          </button>
        </div>
        <pre dir="rtl" className="whitespace-pre-wrap break-words rounded-lg border border-line bg-sand/40 p-3 font-sans text-sm"><FixReplyBody text={reply} /></pre>
      </section>
    </div>
  )
}

/** גוף החלונית — מופרד כדי שאפשר יהיה להציג אותו עם נתונים מוכנים. */
export function LineageFaultPanel({ d }: { d: FaultStatus }) {
  const [sender, setSender] = useState(FIX_DEFAULT_SENDER)
  return (
    <>
      <LineageFaultView d={d} sender={sender} />
      <div className="px-5 pb-5">
        <LineageFixEmailSend beneficiaryId={d.beneficiaryId} email={d.email} sender={sender} onSender={setSender} />
      </div>
    </>
  )
}

export default function LineageFaultButton({ beneficiaryId, variant = 'button' }: { beneficiaryId: string; variant?: 'button' | 'icon' }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [data, setData] = useState<FaultStatus | null>(null)

  const load = async (e: React.MouseEvent) => {
    e.stopPropagation()
    setOpen(true); setErr(''); setData(null); setBusy(true)
    try {
      // אותו מקור כמו "בדוק מצב תיקון" — כדי שהנוסח המוצג יהיה בדיוק מה שנשלח במייל
      const r = await fetch(`/api/admin/lineage-fix-status?id=${encodeURIComponent(beneficiaryId)}`, { cache: 'no-store' })
        .catch(() => { throw new Error(requestErrorMessage(0, null)) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(requestErrorMessage(r.status, d))
      setData(d)
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <>
      {variant === 'icon'
        ? (
          <button type="button" onClick={load} title="מה התקלה בסדר הדורות" className={ROW_ACTION_BTN}>
            <SearchCheck size={14} /> מה התקלה
          </button>
        )
        : (
          <button type="button" onClick={load}
            className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-sm font-bold text-navy-dark hover:bg-sand transition-colors">
            <SearchCheck size={15} /> מה התקלה
          </button>
        )}

      {open && (
        <div className="dlg-backdrop" onClick={e => { e.stopPropagation(); if (!busy) setOpen(false) }}>
          {/* ⚠️ החלונית נפתחת מתוך תא טבלה עם whitespace-nowrap — מבטלים אותו כאן כדי שהטקסט ישבר */}
          <div dir="rtl" onClick={e => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto whitespace-normal break-words text-right">
            <div className="bg-navy px-5 py-4 text-white flex items-start gap-3">
              <SearchCheck size={20} className="flex-shrink-0 mt-0.5" />
              <p className="flex-1 font-bold text-base">מה התקלה בסדר הדורות{data?.family.name ? ` — ${data.family.name}` : ''}</p>
              <button type="button" onClick={() => setOpen(false)} aria-label="סגירה" className="text-white/80 hover:text-white"><X size={18} /></button>
            </div>
            {busy && <p className="p-5 text-slate-500">בודק…</p>}
            {err && <p className="p-5 text-rose-700">{err}</p>}
            {data && <LineageFaultPanel d={data} />}
          </div>
        </div>
      )}
    </>
  )
}
