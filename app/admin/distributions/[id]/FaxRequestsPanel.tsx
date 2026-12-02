'use client'
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Printer, Download, Check } from 'lucide-react'

// ─────────────────────────────────────────────────────────────────────────────
// בקשות שובר בפקס (שלוחת מקש 5) שלא נשלחו מיד: המתקשר שמע "בקשתכם נרשמה
// ונחזור אליכם", והמשרד שולח משכן. מתג: שליחה אוטומטית / רישום בקשה בלבד.
// ת"ז מוצגת מוסתרת (שלוש ספרות אחרונות).
// ─────────────────────────────────────────────────────────────────────────────

interface Req {
  beneficiaryId: string
  familyName: string
  idLast3: string
  fax: string
  center: string
  requestedAt: string
  status: 'pending' | 'sent'
  reason: 'register_only' | 'send_failed'
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })

export default function FaxRequestsPanel({ distributionId }: { distributionId: string }) {
  const [mode, setMode] = useState<'auto' | 'register'>('auto')
  const [rows, setRows] = useState<Req[] | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const api = '/api/admin/holiday-fax'

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${api}?distribution_id=${encodeURIComponent(distributionId)}`, { cache: 'no-store' })
      const d = await res.json()
      if (!res.ok) { setErr(d.error ?? 'הטעינה נכשלה'); return }
      setMode(d.mode); setRows(d.requests)
    } catch { setErr('שגיאת רשת') }
  }, [distributionId])
  useEffect(() => {
    // ⚠️ בתזמון ולא קריאה ישירה — הכלל set-state-in-effect.
    const t = setTimeout(() => { void load() }, 0)
    return () => clearTimeout(t)
  }, [load])

  async function act(key: string, body: Record<string, string>) {
    if (busy) return
    setBusy(key); setErr('')
    try {
      const res = await fetch(api, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ distribution_id: distributionId, ...body }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) setErr(d.error ?? 'הפעולה נכשלה')
      await load()
    } catch { setErr('שגיאת רשת') } finally { setBusy('') }
  }

  const pending = rows?.filter(r => r.status === 'pending').length ?? 0

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3" aria-label="בקשות שובר בפקס">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">בקשות שובר בפקס</h3>
          <p className="text-sm text-slate-600">
            {rows === null ? 'טוען…' : pending ? `${pending} ממתינות לטיפול` : 'אין בקשות ממתינות'}
          </p>
        </div>
        <div role="radiogroup" aria-label="מצב שלוחת הפקס" className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-sm">
          {([['auto', 'שליחה אוטומטית'], ['register', 'רישום בקשה בלבד']] as const).map(([v, label]) => (
            <button key={v} role="radio" aria-checked={mode === v} disabled={!!busy}
              onClick={() => mode !== v && act('mode', { action: 'set_mode', mode: v })}
              className={`px-3 py-1.5 ${mode === v ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode === 'register' && (
        <p className="text-sm text-slate-600">
          המתקשרים לא מקבלים פקס אוטומטי. כל בקשה נרשמת כאן, ואפשר להוריד את השובר כקובץ PDF (גרסת פקס) ולשלוח ממכשיר הפקס במשרד.
        </p>
      )}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}

      {rows && rows.length > 0 && (
        <div>
          <table className="w-full text-sm text-right">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1.5 pe-3 font-medium">משפחה</th><th className="pe-3 font-medium">ת״ז</th>
                <th className="pe-3 font-medium">מספר פקס</th><th className="pe-3 font-medium">מוקד</th>
                <th className="pe-3 font-medium">שעה</th><th className="pe-3 font-medium">סטטוס</th><th />
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.beneficiaryId} className="border-t border-slate-100">
                  <td className="py-2 pe-3">{r.familyName}</td>
                  <td className="pe-3" dir="ltr">***{r.idLast3}</td>
                  <td className="pe-3" dir="ltr">{r.fax}</td>
                  <td className="pe-3">{r.center}</td>
                  <td className="pe-3">{when(r.requestedAt)}</td>
                  <td className="pe-3">{r.status === 'pending' ? 'ממתין' : 'נשלח · חזרנו'}</td>
                  <td className="py-2">
                    {r.status === 'pending' && (
                      <div className="flex flex-wrap gap-1.5 justify-end">
                        <button disabled={!!busy} onClick={() => act(`send:${r.beneficiaryId}`, { action: 'send_now', beneficiary_id: r.beneficiaryId })}
                          className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-white disabled:opacity-50">
                          {busy === `send:${r.beneficiaryId}` ? <Loader2 className="size-3.5 animate-spin" /> : <Printer className="size-3.5" />}
                          שליחת פקס עכשיו
                        </button>
                        {mode === 'register' && (
                          <a href={`${api}?distribution_id=${encodeURIComponent(distributionId)}&beneficiary_id=${encodeURIComponent(r.beneficiaryId)}&pdf=1`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-slate-700">
                            <Download className="size-3.5" />הורדת שובר (PDF לפקס)
                          </a>
                        )}
                        <button disabled={!!busy} onClick={() => act(`done:${r.beneficiaryId}`, { action: 'mark_sent', beneficiary_id: r.beneficiaryId })}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 px-2.5 py-1 text-slate-700 disabled:opacity-50">
                          <Check className="size-3.5" />סימון נשלח
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
