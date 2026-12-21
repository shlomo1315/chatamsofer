'use client'
import { useEffect, useRef, useState } from 'react'
import { Loader2, Plus, Trash2, X } from 'lucide-react'
import { AID_TEMPLATE_LABEL_MAX, AID_TEMPLATE_TEXT_MAX, AID_TEMPLATES_MAX, type AidTemplate } from '@/lib/aidTemplates'

// 🔴 16.12.2026 (שלמה): ניהול תבניות ההודעה למבקש — הוספה, עריכה ומחיקה.
// חלון באמצע המסך עם טשטוש מאחור. השמירה משותפת לכל הצוות.
const NAVY = '#1B3256'
const TITLE = { applicant: 'תבניות להודעה למבקש', approval: 'תבניות לנוסח מייל האישור' } as const
type Row = AidTemplate & { key: number }
let keySeq = 0
const nextKey = () => ++keySeq

export default function AidTemplatesDialog({ initial, startNew, onClose, onSaved, kind = 'applicant' }: {
  initial: AidTemplate[]; startNew: boolean; onClose: () => void; onSaved: (t: AidTemplate[]) => void
  /** approval — השטאנצים של מייל האישור (21.12.2026) */
  kind?: 'applicant' | 'approval'
}) {
  const [rows, setRows] = useState<Row[]>(() => {
    const base = initial.map(t => ({ ...t, key: nextKey() }))
    return startNew ? [...base, { label: '', text: '', key: nextKey() }] : base
  })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const lastLabel = useRef<HTMLInputElement>(null)
  const [focusKey, setFocusKey] = useState<number | null>(startNew ? rows[rows.length - 1]?.key ?? null : null)

  useEffect(() => { if (focusKey != null) lastLabel.current?.focus() }, [focusKey])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [busy, onClose])

  const set = (key: number, patch: Partial<AidTemplate>) => setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)))
  const add = () => {
    if (rows.length >= AID_TEMPLATES_MAX) return
    const key = nextKey()
    setRows(rs => [...rs, { label: '', text: '', key }])
    setFocusKey(key)
  }

  const save = async () => {
    setErr('')
    const filled = rows.filter(r => r.label.trim() || r.text.trim())
    const half = filled.find(r => !r.label.trim() || !r.text.trim())
    if (half) { setErr(`בתבנית "${half.label.trim() || half.text.trim().slice(0, 20)}" חסר ${half.label.trim() ? 'טקסט' : 'שם לכפתור'}.`); return }
    const labels = filled.map(r => r.label.trim())
    const dup = labels.find((l, i) => labels.indexOf(l) !== i)
    if (dup) { setErr(`יש שתי תבניות בשם "${dup}". שנו את אחד השמות.`); return }
    setBusy(true)
    try {
      const r = await fetch(`/api/admin/financial-aid/templates${kind === 'approval' ? '?kind=approval' : ''}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templates: filled.map(({ label, text }) => ({ label, text })) }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(d.error || 'השמירה נכשלה')
      onSaved(d.templates as AidTemplate[])
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'השמירה נכשלה')
    } finally { setBusy(false) }
  }

  return (
    <div className="dlg-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={TITLE[kind]} dir="rtl"
        className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-[#FFFDF9] shadow-2xl">
        <header className="flex items-start gap-3 border-b border-[#E2DDD2] px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-bold text-slate-900">{TITLE[kind]}</h2>
            <p className="mt-0.5 text-[13px] text-slate-500">לחיצה על כפתור מוסיפה את הטקסט שלו להודעה. השינוי נשמר לכל הצוות.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="סגירה"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-[#EFECE5] hover:text-slate-700"><X size={18} /></button>
        </header>

        <ol className="flex flex-col gap-3 overflow-y-auto p-5">
          {rows.length === 0 && <li className="rounded-lg border border-dashed border-[#E2DDD2] p-6 text-center text-[13px] text-slate-500">אין תבניות. הוסיפו תבנית ראשונה.</li>}
          {rows.map((r, i) => (
            <li key={r.key} className="rounded-xl border border-[#E2DDD2] bg-white p-3">
              <div className="flex items-center gap-2">
                <span className="w-5 text-center text-xs font-bold text-slate-400 tabular-nums">{i + 1}</span>
                <label className="sr-only" htmlFor={`tl-${r.key}`}>שם הכפתור</label>
                <input id={`tl-${r.key}`} ref={r.key === focusKey ? lastLabel : undefined} value={r.label} maxLength={AID_TEMPLATE_LABEL_MAX}
                  onChange={e => set(r.key, { label: e.target.value })} placeholder={kind === 'approval' ? 'שם הכפתור, למשל: העברה לבנק' : 'שם הכפתור, למשל: הגשה בשנה האחרונה'}
                  className="min-h-10 flex-1 rounded-md border border-[#E2DDD2] px-3 text-[14px] font-bold" />
                <button type="button" onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))} aria-label={`מחיקת התבנית ${r.label || i + 1}`} title="מחיקה"
                  className="flex h-10 w-10 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-700"><Trash2 size={16} /></button>
              </div>
              <label className="sr-only" htmlFor={`tt-${r.key}`}>הטקסט שנוסף להודעה</label>
              <textarea id={`tt-${r.key}`} value={r.text} maxLength={AID_TEMPLATE_TEXT_MAX} rows={3}
                onChange={e => set(r.key, { text: e.target.value })} placeholder={kind === 'approval' ? 'הטקסט שנכנס למייל האישור, למשל: הסכום יועבר לחשבון הבנק שמסרתם בימים הקרובים.' : 'הטקסט שנכנס להודעה, למשל: שימו לב, הגשתם כבר בקשה בשנה האחרונה. אין אפשרות להגיש בקשה נוספת בשנה זו.'}
                className="mt-2 w-full resize-y rounded-md border border-[#E2DDD2] p-3 text-[14px] leading-6" />
            </li>
          ))}
        </ol>

        <footer className="flex flex-wrap items-center gap-2 border-t border-[#E2DDD2] px-5 py-3">
          <button type="button" onClick={add} disabled={busy || rows.length >= AID_TEMPLATES_MAX}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-md border border-[#E2DDD2] bg-white px-3 text-[13px] font-bold text-slate-800 hover:bg-[#EFECE5] disabled:opacity-50">
            <Plus size={15} /> הוספת תבנית
          </button>
          {err && <p className="text-[13px] font-medium text-red-700" role="alert">{err}</p>}
          <span className="ms-auto flex gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="min-h-10 rounded-md border border-[#E2DDD2] bg-white px-4 text-[13px] font-bold text-slate-700 hover:bg-[#EFECE5]">ביטול</button>
            <button type="button" onClick={save} disabled={busy}
              className="inline-flex min-h-10 items-center gap-2 rounded-md px-4 text-[13px] font-bold text-white transition active:scale-[.98] disabled:opacity-50" style={{ background: NAVY }}>
              {busy && <Loader2 size={15} className="animate-spin" />} שמירת התבניות
            </button>
          </span>
        </footer>
      </div>
    </div>
  )
}
