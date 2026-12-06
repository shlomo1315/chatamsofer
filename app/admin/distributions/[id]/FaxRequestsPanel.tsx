'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Printer, Download, Check, Send, RefreshCw, Search } from 'lucide-react'
import Pagination from '@/components/ui/Pagination'
import { useTablePagination } from '@/lib/useTablePagination'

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
  status: 'pending' | 'sending' | 'sent'
  reason: 'register_only' | 'send_failed' | 'phone_sent'
  lastError?: string | null
  attempts?: number
  sentAt?: string | null
  dispatchedAt?: string | null
  lastAttemptAt?: string | null
}

// 06.12 — השעה שליד הסטטוס: נשלח = אישור המסירה, בשליחה = היציאה לספק.
const statusAt = (r: Req) =>
  r.status === 'sent' ? (r.sentAt ?? r.dispatchedAt ?? null)
    : r.status === 'sending' ? (r.dispatchedAt ?? r.lastAttemptAt ?? null) : null

const STATUS_TEXT: Record<Req['status'], string> = { pending: 'ממתין', sending: 'בשליחה — ממתין לאישור', sent: 'נשלח' }

const when = (iso: string) =>
  new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })

/** YYYY-MM-DD לפי שעון ישראל — מפתח קיבוץ שממוין נכון כמחרוזת. */
const dayKey = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
const dayLabel = (key: string) => {
  const d = new Date(`${key}T12:00:00Z`)
  if (key === dayKey(new Date().toISOString())) return 'היום'
  if (key === dayKey(new Date(Date.now() - 86_400_000).toISOString())) return 'אתמול'
  return d.toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', weekday: 'long', day: 'numeric', month: 'numeric' })
}
const fmt = (n: number) => new Intl.NumberFormat('he-IL').format(n)

const STATUS_CHIP: Record<Req['status'], string> = {
  pending: 'bg-amber-50 text-amber-800 border-amber-200',
  sending: 'bg-sky-50 text-sky-800 border-sky-200',
  sent: 'bg-emerald-50 text-emerald-800 border-emerald-200',
}

export default function FaxRequestsPanel({ distributionId }: { distributionId: string }) {
  const [mode, setMode] = useState<'auto' | 'register'>('auto')
  const [rows, setRows] = useState<Req[] | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [provider, setProvider] = useState<'myfax' | 'technoline' | ''>('')
  const api = '/api/admin/holiday-fax'

  const load = useCallback(async () => {
    try {
      const res = await fetch(`${api}?distribution_id=${encodeURIComponent(distributionId)}`, { cache: 'no-store' })
      const d = await res.json()
      if (!res.ok) { setErr(d.error ?? 'הטעינה נכשלה'); return }
      setMode(d.mode); setRows(d.requests); setProvider(d.provider ?? '')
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

  async function postAction(action: string) {
    const res = await fetch(api, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ distribution_id: distributionId, action }),
    })
    return { ok: res.ok, d: await res.json().catch(() => ({})) }
  }

  // שליחה מרוכזת: השרת שולח מנה בכל קריאה (תקציב זמן), והמסך ממשיך עד שאין מה לשלוח.
  async function sendAll() {
    if (busy) return
    setBusy('all'); setErr(''); setNote('')
    let sent = 0, failed = 0
    try {
      for (let round = 0; round < 200; round++) {
        const { ok, d } = await postAction('send_all')
        if (!ok) { setErr(d.error ?? 'השליחה נכשלה'); break }
        sent += d.sent ?? 0; failed += d.failed ?? 0
        setNote(`נשלחו ${sent}${failed ? `, נכשלו ${failed}` : ''}${d.remaining ? ` · נותרו ${d.remaining}…` : ''}`)
        await load()
        if (!d.remaining || (d.sent ?? 0) + (d.failed ?? 0) === 0) break
      }
    } catch { setErr('שגיאת רשת') } finally { setBusy('') }
  }

  async function checkStatus() {
    if (busy) return
    setBusy('status'); setErr('')
    try {
      const { ok, d } = await postAction('check_status')
      if (!ok) setErr(d.error ?? 'הבדיקה נכשלה')
      else setNote(`הגיעו ${d.delivered ?? 0}${d.failed ? ` · נכשלו ${d.failed} (חזרו לממתינים)` : ''}${d.waiting ? ` · עדיין בשליחה ${d.waiting}` : ''}`)
      await load()
    } catch { setErr('שגיאת רשת') } finally { setBusy('') }
  }

  const pending = rows?.filter(r => r.status === 'pending').length ?? 0
  const sending = rows?.filter(r => r.status === 'sending').length ?? 0
  const sentCount = rows?.filter(r => r.status === 'sent').length ?? 0
  const failedOnce = rows?.filter(r => r.status === 'pending' && r.lastError).length ?? 0

  // סיכום לפי ימים: בקשות שהתקבלו ביום (לפי שעת הבקשה) מול פקסים שנמסרו ביום (לפי שעת המסירה).
  const days = useMemo(() => {
    const m = new Map<string, { requested: number; sent: number }>()
    const bump = (iso: string | null | undefined, k: 'requested' | 'sent') => {
      if (!iso) return
      const d = dayKey(iso)
      const e = m.get(d) ?? { requested: 0, sent: 0 }
      e[k]++; m.set(d, e)
    }
    for (const r of rows ?? []) {
      bump(r.requestedAt, 'requested')
      if (r.status === 'sent') bump(statusAt(r), 'sent')
    }
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [rows])

  const [filter, setFilter] = useState<'all' | Req['status']>('all')
  const [q, setQ] = useState('')
  const visible = useMemo(() => {
    const term = q.trim()
    return (rows ?? []).filter(r =>
      (filter === 'all' || r.status === filter)
      && (!term || r.familyName.includes(term) || r.fax.includes(term) || r.center.includes(term) || r.idLast3.includes(term)))
  }, [rows, filter, q])
  const pg = useTablePagination(visible, { resetKey: `${filter}|${q}` })

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3" aria-label="בקשות שובר בפקס">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-900">בקשות שובר בפקס</h3>
          <p className="text-sm text-slate-600">
            {rows === null ? 'טוען…' : pending ? `${pending} ממתינות לטיפול` : 'אין בקשות ממתינות'}
            {sending ? ` · ${sending} בשליחה` : ''}
            {provider && <span className="text-slate-400"> · שליחה דרך {provider === 'myfax' ? 'MyFax' : 'טכנוליין'}</span>}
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
      <div className="flex flex-wrap gap-2">
        <button disabled={!!busy || !pending} onClick={sendAll}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50">
          {busy === 'all' ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
          שליחת כל הממתינים{pending ? ` (${pending})` : ''}
        </button>
        {provider === 'myfax' && (
          <button disabled={!!busy || !sending} onClick={checkStatus}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 disabled:opacity-50">
            {busy === 'status' ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            בדיקת מצב מסירה
          </button>
        )}
      </div>
      {note && <p role="status" className="text-sm text-slate-700">{note}</p>}
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}

      {/* ── סיכום ── */}
      {rows && rows.length > 0 && (
        <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="grid grid-cols-2 gap-2">
            {[
              { n: sentCount, l: 'נשלחו בהצלחה', c: 'border-emerald-200 bg-emerald-50 text-emerald-800', f: 'sent' as const },
              { n: sending, l: 'בשליחה, ממתין לאישור', c: 'border-sky-200 bg-sky-50 text-sky-800', f: 'sending' as const },
              { n: pending, l: failedOnce ? `ממתינים (${fmt(failedOnce)} אחרי כשל)` : 'ממתינים', c: 'border-amber-200 bg-amber-50 text-amber-800', f: 'pending' as const },
              { n: rows.length, l: 'סה״כ בקשות', c: 'border-slate-200 bg-slate-50 text-slate-800', f: 'all' as const },
            ].map(t => (
              <button key={t.l} type="button" onClick={() => setFilter(t.f)}
                className={`rounded-xl border px-3 py-2.5 text-start transition hover:brightness-95 ${t.c} ${filter === t.f ? 'ring-2 ring-slate-900/20' : ''}`}>
                <span className="block text-2xl font-black tabular-nums">{fmt(t.n)}</span>
                <span className="block text-xs font-semibold opacity-80">{t.l}</span>
              </button>
            ))}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200">
            <p className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">לפי ימים</p>
            <div className="max-h-48 overflow-y-auto">
              <table className="w-full text-right text-sm">
                <thead className="sticky top-0 bg-white text-xs text-slate-500">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">יום</th>
                    <th className="px-3 py-1.5 font-medium">בקשות שהתקבלו</th>
                    <th className="px-3 py-1.5 font-medium">נשלחו בהצלחה</th>
                  </tr>
                </thead>
                <tbody>
                  {days.map(([k, v]) => (
                    <tr key={k} className="border-t border-slate-100">
                      <td className="px-3 py-1.5 text-slate-700">{dayLabel(k)}</td>
                      <td className="px-3 py-1.5 tabular-nums text-slate-700">{v.requested ? fmt(v.requested) : '—'}</td>
                      <td className="px-3 py-1.5 font-bold tabular-nums text-emerald-700">{v.sent ? fmt(v.sent) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-slate-200 bg-slate-50 text-xs font-bold text-slate-700">
                  <tr>
                    <td className="px-3 py-1.5">סה״כ</td>
                    <td className="px-3 py-1.5 tabular-nums">{fmt(rows.length)}</td>
                    <td className="px-3 py-1.5 tabular-nums text-emerald-700">{fmt(sentCount)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── רשימת המשפחות ── */}
      {rows && rows.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex overflow-hidden rounded-lg border border-slate-300 text-xs">
              {([['all', 'הכל', rows.length], ['sent', 'נשלחו', sentCount], ['sending', 'בשליחה', sending], ['pending', 'ממתינים', pending]] as const).map(([v, l, n]) => (
                <button key={v} type="button" onClick={() => setFilter(v)}
                  className={`px-3 py-1.5 font-semibold ${filter === v ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>
                  {l} <span className="tabular-nums opacity-70">{fmt(n)}</span>
                </button>
              ))}
            </div>
            <label className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute inset-y-0 start-2.5 my-auto size-3.5 text-slate-400" />
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="חיפוש: שם, פקס, מוקד…"
                className="w-full rounded-lg border border-slate-300 py-1.5 pe-3 ps-8 text-sm" />
            </label>
          </div>
          {visible.length === 0 ? (
            <p className="py-4 text-center text-sm text-slate-500">אין בקשות שמתאימות לסינון</p>
          ) : (
          <table className="w-full text-sm text-right">
            <thead className="text-slate-500">
              <tr>
                <th className="py-1.5 pe-3 font-medium">משפחה</th><th className="pe-3 font-medium">ת״ז</th>
                <th className="pe-3 font-medium">מספר פקס</th><th className="pe-3 font-medium">מוקד</th>
                <th className="pe-3 font-medium">בקשה</th><th className="pe-3 font-medium">סטטוס</th><th />
              </tr>
            </thead>
            <tbody>
              {pg.rows.map(r => (
                <tr key={r.beneficiaryId} className="border-t border-slate-100">
                  <td className="py-2 pe-3 font-semibold text-slate-800">{r.familyName}</td>
                  <td className="pe-3 text-slate-600" dir="ltr">***{r.idLast3}</td>
                  <td className="pe-3 text-slate-600" dir="ltr">{r.fax}</td>
                  <td className="pe-3 text-slate-600">{r.center}</td>
                  <td className="pe-3 text-slate-600">{when(r.requestedAt)}</td>
                  <td className="pe-3">
                    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-bold ${STATUS_CHIP[r.status] ?? ''}`}>
                      {STATUS_TEXT[r.status] ?? r.status}
                    </span>
                    {statusAt(r) && <span className="block text-xs text-slate-500">{when(statusAt(r) as string)}</span>}
                    {r.status === 'pending' && r.lastError && (
                      <span className="block text-xs text-red-700">{r.lastError}{r.attempts ? ` · ניסיון ${r.attempts}` : ''}</span>
                    )}
                  </td>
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
          )}
          {visible.length > 0 && (
            <Pagination page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} onSize={pg.setSize} />
          )}
        </div>
      )}
    </section>
  )
}
