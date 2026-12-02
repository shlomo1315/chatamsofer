'use client'
import { useState } from 'react'
import { ListChecks, X, Check } from 'lucide-react'
import { requestErrorMessage } from '@/lib/lineageFaultNotice'

// כלל שבעת הדורות על כל התיקים הפתוחים (ממתין, בבדיקה, השלמת מסמכים).
// הפתיחה מריצה תצוגה מקדימה בלבד; השינוי במסד רק אחרי לחיצה על "אישור".
// דור 5 ומטה → נדחה עם הסיבה של הכלל. דור 6 → לבדיקה ידנית, לא משתנה.
type Person = { id: string; name: string; generation: number | null; status: string | null }
type Summary = {
  total: number; ok: number; reject: Person[]; borderline: Person[]; unknown: Person[]
  rejected?: number; linksSent?: number; failed?: { name: string; error: string }[]
}

const API = '/api/admin/lineage/min-generations-sweep'

const STATUS_HE: Record<string, string> = {
  pending: 'ממתין', review: 'בבדיקה', deep_review: 'בדיקה מעמיקה',
  docs_pending: 'השלמת מסמכים', docs_returned: 'מסמכים הוחזרו',
}

async function post(payload: object): Promise<Summary> {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
    .catch(() => { throw new Error(requestErrorMessage(0, null)) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(requestErrorMessage(r.status, d))
  return d
}

function PeopleList({ title, people, open }: { title: string; people: Person[]; open?: boolean }) {
  if (!people.length) return null
  return (
    <details className="rounded-xl border border-line px-3 py-2" open={open}>
      <summary className="cursor-pointer font-semibold text-slate-700">{title} ({people.length})</summary>
      <ul className="mt-2 space-y-0.5 text-slate-600 max-h-56 overflow-y-auto">
        {people.map(p => (
          <li key={p.id}>
            <a href={`/admin/beneficiaries/${p.id}`} target="_blank" rel="noreferrer" className="hover:underline">{p.name}</a>
            <span className="text-slate-400">
              {p.generation != null ? ` · דור ${p.generation}` : ''}{p.status ? ` · ${STATUS_HE[p.status] ?? p.status}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}

export default function MinGenerationsSweepButton() {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [plan, setPlan] = useState<Summary | null>(null)
  const [result, setResult] = useState<Summary | null>(null)
  const [sendLinks, setSendLinks] = useState(true)

  const openPreview = async () => {
    setOpen(true); setPlan(null); setResult(null); setErr(''); setBusy(true)
    try { setPlan(await post({})) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const apply = async () => {
    setBusy(true); setErr('')
    try { setResult(await post({ apply: true, sendLinks })) } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const close = () => {
    if (busy) return
    setOpen(false)
    if (result) window.location.reload()
  }

  const s = result ?? plan

  return (
    <>
      <button type="button" onClick={openPreview}
        className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-white px-3.5 py-2 text-sm font-bold text-navy-dark hover:bg-sand transition-colors">
        <ListChecks size={15} /> בדיקת שבעת הדורות
      </button>

      {open && (
        <div className="dlg-backdrop" onClick={close}>
          <div dir="rtl" onClick={e => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto">
            <div className="bg-navy px-5 py-4 text-white flex items-start gap-3">
              <ListChecks size={20} className="flex-shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="font-bold text-base">בדיקת שבעת הדורות בכל התיקים הפתוחים</p>
                <p className="text-gold-soft text-xs mt-1">
                  אין צאצא רשום בדור נמוך מ-7. תיק בדור 5 ומטה יעבור ל&quot;נדחה&quot;, כמו ברישום.
                  תיק בדור 6 מוצג לבדיקה ולא משתנה. מאושרים לא נבדקים. שום דבר לא משתנה עד הלחיצה על אישור.
                </p>
              </div>
              <button onClick={close} className="text-line hover:text-white"><X size={18} /></button>
            </div>

            <div className="p-5 space-y-4 text-sm">
              {busy && !s && <p className="text-slate-500">בודק את כל התיקים…</p>}
              {err && <p className="text-red-700 font-semibold">{err}</p>}

              {s && (
                <>
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {[
                      ['תיקים פתוחים', s.total],
                      ['7 דורות ומעלה', s.ok],
                      [result ? 'נדחו' : 'יידחו', result ? result.rejected ?? 0 : s.reject.length],
                      ['לבדיקה ידנית', s.borderline.length + s.unknown.length],
                    ].map(([l, v]) => (
                      <div key={l} className="rounded-xl border border-line px-3 py-2">
                        <dt className="text-xs text-slate-500">{l}</dt>
                        <dd className="text-xl font-bold text-navy-dark">{v}</dd>
                      </div>
                    ))}
                  </dl>

                  <PeopleList title={result ? 'נדחו (פחות משבעה דורות)' : 'יידחו (פחות משבעה דורות)'} people={s.reject} open={!result} />
                  <PeopleList title="דור 6: לבדוק אם הנרשם עצמו חסר בשרשרת" people={s.borderline} />
                  <PeopleList title="אין סדר דורות ואין שיוך לעץ" people={s.unknown} />

                  {result && (
                    <p className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                      <Check size={15} /> בוצע. {result.rejected ?? 0} תיקים עברו לנדחה{sendLinks ? `, ${result.linksSent ?? 0} קיבלו קישור לתיקון במייל` : ''}.
                    </p>
                  )}
                  {result?.failed && result.failed.length > 0 && (
                    <ul className="text-red-700 space-y-0.5">
                      {result.failed.map((f, i) => <li key={i}>{f.name}: {f.error}</li>)}
                    </ul>
                  )}

                  {!result && s.reject.length > 0 && (
                    <label className="flex items-center gap-2 text-slate-700">
                      <input type="checkbox" checked={sendLinks} disabled={busy} onChange={e => setSendLinks(e.target.checked)} />
                      לשלוח לכל משפחה שנדחתה מייל עם קישור לתיקון סדר הדורות (מי שאין לו מייל או שכבר קיבל קישור בתוקף ידולג)
                    </label>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button type="button" disabled={busy} onClick={close}
                      className="rounded-xl border border-line px-4 py-2 font-semibold text-slate-600 hover:bg-sand disabled:opacity-50">
                      {result ? 'סגירה' : 'ביטול'}
                    </button>
                    {!result && s.reject.length > 0 && (
                      <button type="button" disabled={busy} onClick={apply}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 px-4 py-2 font-bold text-white hover:bg-red-800 disabled:opacity-50">
                        <Check size={15} /> {busy ? 'מעדכן…' : `אישור: ${s.reject.length} לנדחה`}
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
