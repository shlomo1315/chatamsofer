'use client'
import { useEffect, useRef, useState } from 'react'
import { Loader2, Lock, Pencil, Plus, X } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { currencySymbol, type AidCurrency } from '@/lib/aidCurrency'
import { appendTemplate, DEFAULT_AID_APPROVAL_TEMPLATES, type AidTemplate } from '@/lib/aidTemplates'
import { formatAidDate, nextAllowedDate } from '@/lib/aidYearLimit'
import AidTemplatesDialog from './AidTemplatesDialog'

// 🔴 21.12.2026 (שלמה): חלונית "אישור הבקשה" — לפי המוקאפ שאושר.
// סכום + מטבע (ממולא מתשובת המנהל), שטאנצים לנוסח + עריכה חופשית, ותצוגה חיה של המייל המעוצב
// (אותה פונקציה ששולחת — decide עם preview). באמצע המסך עם טשטוש מאחור.
const NOTE_MAX = 1000

export interface AidApproveDialogProps {
  requestId: string
  requestNo?: number | null
  applicantName: string
  applicantEmail?: string | null
  createdAt: string
  initialAmount?: number | null
  initialCurrency?: AidCurrency
  /** תשובת המנהל, להצגה מתחת לסכום כשהוא מולא ממנה */
  managerReply?: string | null
  onClose: () => void
  onDone: () => void
}

export default function AidApproveDialog(p: AidApproveDialogProps) {
  const toast = useToast()
  const [amount, setAmount] = useState(p.initialAmount ? String(p.initialAmount) : '')
  const [currency, setCurrency] = useState<AidCurrency>(p.initialCurrency ?? 'ILS')
  const [note, setNote] = useState('')
  const [templates, setTemplates] = useState<AidTemplate[]>(DEFAULT_AID_APPROVAL_TEMPLATES)
  const [tplEdit, setTplEdit] = useState<null | 'edit' | 'new'>(null)
  const [mail, setMail] = useState<{ subject: string; html: string } | null>(null)
  const [loadingMail, setLoadingMail] = useState(false)
  const [busy, setBusy] = useState(false)
  const amountRef = useRef<HTMLInputElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)

  const num = Math.round(Number(amount.replace(/[^\d.]/g, '')))
  const valid = num > 0 && num < 10_000_000

  useEffect(() => {
    let alive = true
    fetch('/api/admin/financial-aid/templates?kind=approval', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).then(d => { if (alive && Array.isArray(d?.templates)) setTemplates(d.templates) })
      .catch(() => {})
    amountRef.current?.focus()
    return () => { alive = false }
  }, [])

  // תצוגת המייל — מתעדכנת חצי שנייה אחרי שמפסיקים להקליד
  useEffect(() => {
    if (!valid) return
    let alive = true
    const t = setTimeout(async () => {
      setLoadingMail(true)
      try {
        const r = await fetch('/api/admin/financial-aid/decide', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: p.requestId, status: 'approved', amount: num, currency, note, preview: true }),
        })
        const d = await r.json().catch(() => ({}))
        if (alive && r.ok) setMail({ subject: d.subject, html: d.html })
      } catch { /* התצוגה אינה חוסמת */ } finally { if (alive) setLoadingMail(false) }
    }, 450)
    return () => { alive = false; clearTimeout(t) }
  }, [p.requestId, num, currency, note, valid])

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy && !tplEdit) p.onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [busy, tplEdit, p])

  const confirm = async () => {
    if (!valid || busy) return
    setBusy(true)
    try {
      const r = await fetch('/api/admin/financial-aid/decide', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: p.requestId, status: 'approved', amount: num, currency, note }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'האישור נכשל')
      toast.success(d.mailed ? 'הבקשה אושרה והמייל נשלח למגיש' : 'הבקשה אושרה (המייל למגיש לא נשלח)')
      p.onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'האישור נכשל')
    } finally { setBusy(false) }
  }

  const until = formatAidDate(nextAllowedDate(p.createdAt).toISOString())

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="aid-approve-t" dir="rtl"
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) p.onClose() }}
      className="fixed inset-0 z-50 grid place-items-center bg-slate-900/35 p-4 backdrop-blur-md">
      <div className="flex max-h-[92vh] w-full max-w-[1040px] flex-col overflow-hidden rounded-2xl bg-[#FFFDF9] shadow-2xl">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-0.5 border-b border-[#E2DDD2] px-5 py-4">
          <h2 id="aid-approve-t" className="text-[18px] font-extrabold text-slate-900">אישור הבקשה</h2>
          <span className="text-[13px] text-slate-500">{p.requestNo ? `בקשה ${p.requestNo} · ` : ''}{p.applicantName}</span>
          <button type="button" onClick={p.onClose} disabled={busy} aria-label="סגירה"
            className="ms-auto flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-[#EFECE5] hover:text-slate-700"><X size={18} /></button>
        </header>

        <div className="grid flex-1 overflow-y-auto md:grid-cols-2">
          {/* טופס */}
          <div className="flex flex-col gap-5 border-b border-[#EEE9DF] p-5 md:border-b-0 md:border-l">
            <div>
              <label htmlFor="aid-approve-amt" className="mb-1.5 block text-[13px] font-bold text-slate-700">הסכום שאושר</label>
              <div className="flex gap-2">
                <input id="aid-approve-amt" ref={amountRef} inputMode="numeric" dir="ltr" value={amount}
                  onChange={e => setAmount(e.target.value.replace(/[^\d]/g, ''))} onKeyDown={e => { if (e.key === 'Enter') confirm() }}
                  placeholder="0"
                  className="min-h-12 min-w-0 flex-1 rounded-xl border-[1.5px] border-[#E2DDD2] bg-white px-4 text-left text-2xl font-black tabular-nums text-[#1E6B3A] focus:border-[#1E6B3A] focus:outline-none focus:ring-2 focus:ring-[#E5F3E9]" />
                <div role="radiogroup" aria-label="מטבע" className="inline-flex overflow-hidden rounded-xl border-[1.5px] border-[#E2DDD2] bg-white">
                  {(['ILS', 'USD'] as const).map(c => (
                    <button key={c} type="button" role="radio" aria-checked={currency === c} onClick={() => setCurrency(c)}
                      className={`min-h-12 min-w-12 px-3 text-lg font-extrabold ${currency === c ? 'bg-[#1E6B3A] text-white' : 'text-slate-500 hover:bg-[#EFECE5]'}`}>
                      {currencySymbol(c)}
                    </button>
                  ))}
                </div>
              </div>
              {p.initialAmount && p.managerReply
                ? <p className="mt-2 rounded-lg bg-[#FBE6D6] px-3 py-1.5 text-[13px] text-[#8A3A10]">מולא מתשובת המנהל: &quot;{p.managerReply.slice(0, 80)}{p.managerReply.length > 80 ? '…' : ''}&quot;. אפשר לשנות.</p>
                : null}
            </div>

            <div>
              <label htmlFor="aid-approve-note" className="mb-1.5 block text-[13px] font-bold text-slate-700">
                נוסח שיתווסף למייל למגיש <span className="font-normal text-slate-500">(לא חובה)</span>
              </label>
              <div className="mb-2 flex flex-wrap items-center gap-1.5">
                {templates.map(t => (
                  <button key={t.label} type="button" title={t.text}
                    onClick={() => { setNote(n => appendTemplate(n, t.text).slice(0, NOTE_MAX)); noteRef.current?.focus() }}
                    className="min-h-9 rounded-full border border-[#E2DDD2] bg-white px-3 text-[13px] font-semibold text-slate-700 hover:border-[#26446F] hover:text-[#1B3256]">
                    {t.label}
                  </button>
                ))}
                <button type="button" onClick={() => setTplEdit('new')}
                  className="inline-flex min-h-9 items-center gap-1 rounded-full border border-dashed border-[#B9C4D6] bg-white px-3 text-[13px] font-semibold text-[#26446F] hover:bg-[#F1F4F9]">
                  <Plus size={14} /> תבנית חדשה
                </button>
                {templates.length > 0 && (
                  <button type="button" onClick={() => setTplEdit('edit')}
                    className="inline-flex min-h-9 items-center gap-1 px-2 text-[13px] font-semibold text-[#26446F] underline-offset-2 hover:underline">
                    <Pencil size={13} /> עריכת התבניות
                  </button>
                )}
              </div>
              <textarea id="aid-approve-note" ref={noteRef} value={note} maxLength={NOTE_MAX} rows={5}
                onChange={e => setNote(e.target.value)} placeholder="לחצו על תבנית או כתבו חופשי…"
                className="w-full resize-y rounded-xl border-[1.5px] border-[#E2DDD2] bg-white p-3 text-[15px] leading-7 focus:border-[#26446F] focus:outline-none" />
            </div>

            <p className="flex items-start gap-2.5 rounded-lg bg-[#E7EDF6] px-3 py-2.5 text-[13px] text-[#2B4C7E]">
              <Lock size={15} className="mt-0.5 shrink-0" aria-hidden />
              <span>אחרי האישור לא תתאפשר הגשת בקשה נוספת למספר הזהות הזה עד <b className="tabular-nums">{until}</b>, שנה מיום הגשת הבקשה.</span>
            </p>
          </div>

          {/* תצוגת המייל */}
          <div className="flex flex-col bg-[#EEF1F5] p-5">
            <div className="mb-2 flex items-center justify-between text-[12px] font-bold text-slate-500">
              <span>כך המגיש יקבל את המייל</span>
              {loadingMail ? <Loader2 size={14} className="animate-spin" aria-label="מעדכן" /> : <span>מתעדכן תוך כדי הקלדה</span>}
            </div>
            <div className="mb-2 grid grid-cols-[44px_1fr] gap-y-0.5 rounded-lg bg-white px-3 py-2 text-[13px]">
              <span className="text-slate-500">אל</span><span dir="ltr" className="text-end">{p.applicantEmail || <b className="text-red-700">אין כתובת מייל, המייל לא יישלח</b>}</span>
              <span className="text-slate-500">נושא</span><span>{mail?.subject ?? '—'}</span>
            </div>
            {valid && mail
              ? <iframe title="המייל למגיש" srcDoc={mail.html} sandbox="" className="min-h-[420px] w-full flex-1 rounded-xl border border-[#DCE1E8] bg-white" />
              : <div className="grid min-h-[420px] flex-1 place-items-center rounded-xl border border-dashed border-[#C9D1DC] bg-white/60 text-[13px] text-slate-500">
                  {valid ? <Loader2 size={18} className="animate-spin" /> : 'הזינו סכום כדי לראות את המייל'}
                </div>}
          </div>
        </div>

        <footer className="flex flex-wrap items-center gap-2 border-t border-[#E2DDD2] bg-[#F8F5EF] px-5 py-3">
          <button type="button" onClick={confirm} disabled={!valid || busy}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#1E6B3A] px-5 text-[14px] font-bold text-white transition hover:bg-[#185A2B] active:scale-[.98] disabled:opacity-45">
            {busy ? <Loader2 size={15} className="animate-spin" /> : '✓'} {p.applicantEmail ? 'אישור ושליחת המייל' : 'אישור הבקשה'}
          </button>
          <button type="button" onClick={p.onClose} disabled={busy}
            className="min-h-11 rounded-lg border border-[#E2DDD2] bg-white px-4 text-[14px] font-bold text-slate-700 hover:bg-[#EFECE5]">ביטול</button>
          <span className="ms-auto text-[13px] text-slate-500">הסטטוס יעבור ל&quot;מאושר&quot;, והמייל יירשם בשרשור &quot;מגיש הבקשה&quot;</span>
        </footer>
      </div>

      {tplEdit && (
        <AidTemplatesDialog kind="approval" initial={templates} startNew={tplEdit === 'new'} onClose={() => setTplEdit(null)}
          onSaved={t => { setTemplates(t); setTplEdit(null); toast.success('התבניות נשמרו') }} />
      )}
    </div>
  )
}
