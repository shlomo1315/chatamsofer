'use client'
import { useState } from 'react'
import { SearchCheck, X, Copy, Check } from 'lucide-react'
import { requestErrorMessage } from '@/lib/lineageFaultNotice'
import type { FaultExplanation } from '@/lib/lineageFaultExplain'

// "מה התקלה" — למשפחה שעונה "מילאנו, הכול תקין": מה המערכת מחשבת עכשיו מול
// הקובץ המאושר, באיזה דור השרשרת נשברת, מה בעץ ומה מצופה, ומה המשפחה כבר
// שלחה בקישור. קריאה בלבד — ראו lib/lineageFaultExplain.ts.
export type FaultData = FaultExplanation & {
  family: { id_number: string | null; name: string | null; status: string | null; deep_review_reason: string | null }
}

const fmt = (iso: string | null) => iso ? new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : ''

export function LineageFaultView({ d }: { d: FaultData }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(d.replyText); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* דפדפן בלי הרשאה */ }
  }
  return (
    <div className="space-y-5 p-5 text-sm">
      <section className={`rounded-xl border p-4 ${d.ok ? 'border-emerald-200 bg-emerald-50' : 'border-rose-200 bg-rose-50'}`}>
        <p className={`font-bold text-base ${d.ok ? 'text-emerald-800' : 'text-rose-800'}`}>
          {d.ok ? 'תקין כעת מול הקובץ המאושר' : d.label}
        </p>
        {!d.ok && d.failedGeneration != null && <p className="mt-1 text-rose-700">השרשרת נשברת בדור {d.failedGeneration}</p>}
        {d.family.deep_review_reason && <p className="mt-2 text-xs text-slate-600">הסיבה שנרשמה בתיק: {d.family.deep_review_reason}</p>}
      </section>

      <section>
        <h3 className="mb-2 font-bold text-navy-dark">דור אחר דור</h3>
        <table className="w-full border-collapse text-right">
          <thead>
            <tr className="border-b border-line text-xs text-slate-500">
              <th className="py-1.5 pl-2 font-medium">דור</th>
              <th className="py-1.5 pl-2 font-medium">מה כתוב בעץ</th>
              <th className="py-1.5 font-medium">בקובץ המאושר</th>
            </tr>
          </thead>
          <tbody>
            {d.rows.map(r => (
              <tr key={r.generation} className={`border-b border-line/60 align-top ${r.ok === false ? 'bg-rose-50' : ''}`}>
                <td className="py-2 pl-2 tabular-nums text-slate-500">{r.generation}</td>
                <td className="py-2 pl-2">
                  {r.name || (r.isFamily ? <span className="text-slate-500">המשפחה עצמה</span> : <span className="text-slate-400">חסר</span>)}
                </td>
                <td className="py-2">
                  {r.ok === true && <span className="text-emerald-700">תואם</span>}
                  {r.ok === false && (
                    <span className="text-rose-700">
                      {r.isFamily ? 'המשפחה לא יכולה לשבת בתוך חמשת הדורות' : r.expected.length ? `מצופה: ${r.expected.join(' / ')}` : 'אין שם מתאים בקובץ במקום הזה'}
                    </span>
                  )}
                  {r.ok === null && <span className="text-slate-400">{r.generation === 1 ? 'השורש' : 'לא נבדק'}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <h3 className="mb-2 font-bold text-navy-dark">מה המשפחה כבר ענתה בקישור</h3>
        {d.link
          ? <p className="mb-2 text-xs text-slate-600">קישור נשלח · {d.link.opened ? 'נפתח' : 'לא נפתח'}{d.link.expired ? ' · פג תוקף' : ''}</p>
          : <p className="mb-2 text-xs text-slate-600">לא נשלח קישור תיקון</p>}
        {d.answers.length === 0
          ? <p className="text-slate-500">אין תשובות מהקישור</p>
          : (
            <ul className="space-y-2">
              {d.answers.map((a, i) => (
                <li key={i} className="rounded-lg border border-line p-3">
                  <p className="text-xs text-slate-500">{fmt(a.at)}</p>
                  {a.text && <p className="mt-1 whitespace-pre-wrap">{a.text}</p>}
                  {a.chain.length > 0 && (
                    <p className="mt-1 text-xs text-slate-600">
                      {a.chain.map(e => `${e.generation}. ${e.name}`).join(' ← ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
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
        <pre dir="rtl" className="whitespace-pre-wrap rounded-lg border border-line bg-sand/40 p-3 font-sans text-sm">{d.replyText}</pre>
      </section>
    </div>
  )
}

export default function LineageFaultButton({ beneficiaryId, variant = 'button' }: { beneficiaryId: string; variant?: 'button' | 'icon' }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [data, setData] = useState<FaultData | null>(null)

  const load = async (e: React.MouseEvent) => {
    e.stopPropagation()
    setOpen(true); setErr(''); setData(null); setBusy(true)
    try {
      const r = await fetch(`/api/admin/beneficiaries/${beneficiaryId}/lineage-fault`, { cache: 'no-store' })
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
          <button type="button" onClick={load} title="מה התקלה בסדר הדורות"
            className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-ink-soft hover:border-gold hover:bg-sand hover:text-navy transition-colors">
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
          <div dir="rtl" onClick={e => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="bg-navy px-5 py-4 text-white flex items-start gap-3">
              <SearchCheck size={20} className="flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="font-bold text-base">מה התקלה בסדר הדורות{data?.family.name ? ` — ${data.family.name}` : ''}</p>
                <p className="text-gold-soft text-xs mt-1">חישוב עכשיו מול הקובץ המאושר. שום דבר לא משתנה.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label="סגירה" className="text-white/80 hover:text-white"><X size={18} /></button>
            </div>
            {busy && <p className="p-5 text-slate-500">בודק…</p>}
            {err && <p className="p-5 text-rose-700">{err}</p>}
            {data && <LineageFaultView d={data} />}
          </div>
        </div>
      )}
    </>
  )
}
