'use client'
import { useState } from 'react'
import { Loader2, Download, Upload, Check, X } from 'lucide-react'

// ─────────────────────────────────────────────────────────────────────────────
// ייבוא מוקדי החגים מאקסל.
//
// 🔴 שני שלבים: העלאה מחזירה תצוגה מקדימה (סדר ההשמעה המלא, שגיאות, ומה ייסגר),
// ורק "אישור הייבוא" כותב. סדר השורות בקובץ הוא סדר ההשמעה בשלוחה.
// ─────────────────────────────────────────────────────────────────────────────

interface Preview {
  summary: { create: number; update: number; errors: number; close: number }
  distribution: { id: string; name: string | null } | null
  order: { city: string; name: string; number: number; isNew: boolean }[]
  errors: { row: number; message: string }[]
  duplicates: string[]
  close: string[]
}

export default function HolidayCentersImport({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [openLatest, setOpenLatest] = useState(true)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  async function send(confirm: boolean) {
    if (!file) return
    setBusy(true); setMsg('')
    try {
      const fd = new FormData()
      fd.append('file', file)
      if (openLatest) fd.append('openIn', 'latest')
      if (confirm) fd.append('confirm', 'true')
      const res = await fetch('/api/admin/holiday-centers/import', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) { setMsg(d.error ?? 'הייבוא נכשל'); setPreview(null); return }
      if (!confirm) { setPreview(d as Preview); return }
      setPreview(null); setFile(null)
      setMsg([
        `נוספו ${d.created}, עודכנו ${d.updated}`,
        openLatest ? `נפתחו לבחירה ${d.opened}, נסגרו ${d.closed}` : '',
        d.failures?.length ? `נכשלו: ${d.failures.join('; ')}` : '',
      ].filter(Boolean).join(' · '))
      onDone()
    } catch { setMsg('שגיאת רשת') } finally { setBusy(false) }
  }

  return (
    <div className="rounded-xl border border-line bg-sand/60 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h4 className="text-sm font-extrabold text-navy-dark">ייבוא מוקדים מאקסל</h4>
        <button type="button" onClick={onClose} title="סגירה" className="text-slate-400 hover:text-slate-600"><X size={16} /></button>
      </div>
      <p className="mb-3 text-xs leading-relaxed text-slate-600">
        עמודות חובה: <strong>עיר</strong> ו<strong>שם המוקד</strong>. רשות: כתובת, שעות, טלפון, אזור, קיבולת.
        {' '}<strong>סדר השורות בקובץ הוא סדר ההשמעה בטלפון.</strong> מוקד קיים (אותה עיר ושם) מתעדכן, ותא ריק לא מוחק ערך קיים.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <a href="/api/admin/holiday-centers/import"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-line-strong">
          <Download size={13} /> הורדת תבנית
        </a>
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-line-strong">
          <Upload size={13} /> {file ? file.name : 'בחירת קובץ'}
          <input type="file" accept=".xlsx" className="hidden"
            onChange={e => { setFile(e.target.files?.[0] ?? null); setPreview(null); setMsg('') }} />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-slate-700">
          <input type="checkbox" checked={openLatest} onChange={e => { setOpenLatest(e.target.checked); setPreview(null) }} />
          לפתוח לבחירה בחלוקה הפעילה, ולסגור מוקדים שאינם בקובץ
        </label>
        <button type="button" onClick={() => send(false)} disabled={!file || busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-navy px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">
          {busy && !preview ? <Loader2 size={13} className="animate-spin" /> : null} תצוגה מקדימה
        </button>
      </div>

      {preview && (
        <div className="mt-4 flex flex-col gap-3 text-sm">
          <p className="text-slate-700">
            {preview.summary.create} מוקדים חדשים · {preview.summary.update} יעודכנו
            {preview.summary.errors ? ` · ${preview.summary.errors} שורות נדחו` : ''}
            {preview.distribution ? ` · ייפתחו לבחירה בחלוקה "${preview.distribution.name ?? ''}"` : ''}
          </p>

          <div>
            <p className="mb-1 text-xs font-bold text-slate-600">סדר ההשמעה בטלפון (המספר הוא ההקשה של העיר)</p>
            <ol className="max-h-60 overflow-auto rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
              {preview.order.map(c => (
                <li key={`${c.city}|${c.name}`} className="py-0.5">
                  <span className="ml-1.5 inline-block min-w-5 font-bold text-navy">{c.number}</span>
                  {c.city === c.name ? c.city : `${c.city} — ${c.name}`}
                  {c.isNew && <span className="mr-1.5 rounded bg-emerald-50 px-1 text-[10px] font-bold text-emerald-700">חדש</span>}
                </li>
              ))}
            </ol>
          </div>

          {preview.close.length > 0 && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              ייסגרו לבחירה חדשה (מי שכבר בחר נשאר): {preview.close.join(', ')}
            </p>
          )}
          {(preview.errors.length > 0 || preview.duplicates.length > 0) && (
            <ul className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {preview.errors.map(e => <li key={e.row}>שורה {e.row}: {e.message}</li>)}
              {preview.duplicates.map(d => <li key={d}>כפילות (נשמרה הראשונה): {d}</li>)}
            </ul>
          )}

          <div>
            <button type="button" onClick={() => send(true)} disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-navy px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} אישור הייבוא
            </button>
          </div>
        </div>
      )}

      {msg && <p className="mt-3 text-xs font-bold text-slate-700">{msg}</p>}
    </div>
  )
}
