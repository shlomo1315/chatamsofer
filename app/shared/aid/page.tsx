'use client'
import { aidMoney } from '@/lib/aidCurrency'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Lock, LogIn, LogOut, Loader2, RefreshCw, Search } from 'lucide-react'
import DataTable, { type Column } from '@/components/ui/DataTable'
import { ST, ST_ORDER, type DisplayStatus, fmtMoney, fmtDate } from '@/lib/aidDepartmentV2'

// ─────────────────────────────────────────────────────────────────────────────
// קישור צפייה בבקשות הסיוע — מוגן בסיסמה, קריאה בלבד (כמו /shared/distributions).
// הסיסמה נקבעת בהגדרות ← "שיתוף בקשות סיוע".
// ─────────────────────────────────────────────────────────────────────────────

interface AidView {
  id: string; no: number | null; name: string; idNumber: string; phone: string; city: string
  type: string; source: string; createdAt: string; requested: number | null; status: DisplayStatus
  approved: number | null; currency?: 'ILS' | 'USD'; sentToManagerAt: string | null; answeredAt: string | null
  bank: string; branch: string; account: string
}

const PILL: Record<DisplayStatus, string> = {
  pending: 'bg-slate-100 text-slate-700', deep: 'bg-violet-50 text-violet-700', inquiry: 'bg-amber-50 text-amber-800',
  manager: 'bg-sky-50 text-sky-700', back: 'bg-orange-50 text-orange-700', approved: 'bg-emerald-50 text-emerald-700',
  rejected: 'bg-rose-50 text-rose-700',
}

function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('')
    try {
      const r = await fetch('/api/shared/aid/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) })
      const d = await r.json().catch(() => ({}))
      if (r.ok) onDone(); else setErr(d.error ?? 'הכניסה נכשלה')
    } catch { setErr('שגיאת תקשורת') }
    setBusy(false)
  }
  return (
    <div className="min-h-screen grid place-items-center bg-slate-50 p-6" dir="rtl">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
        <div className="mb-5 flex items-center gap-2 text-navy"><Lock size={18} /><h1 className="text-lg font-extrabold">בקשות סיוע · צפייה</h1></div>
        <label className="mb-1.5 block text-sm font-semibold text-slate-700">סיסמה</label>
        <input type="password" autoFocus value={pw} onChange={e => setPw(e.target.value)}
          className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-navy" />
        {err && <p className="mt-2 text-sm text-rose-600">{err}</p>}
        <button disabled={busy || !pw} className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-navy px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
          {busy ? <Loader2 size={16} className="animate-spin" /> : <LogIn size={16} />}כניסה
        </button>
      </form>
    </div>
  )
}

export default function SharedAidPage() {
  const [state, setState] = useState<'loading' | 'login' | 'ready' | 'error'>('loading')
  const [rows, setRows] = useState<AidView[]>([])
  const [loadedAt, setLoadedAt] = useState<Date | null>(null)
  const [fil, setFil] = useState<DisplayStatus | ''>('')
  const [type, setType] = useState('')
  const [q, setQ] = useState('')

  const fetchRows = useCallback(() => fetch('/api/shared/aid', { cache: 'no-store' })
    .then(async r => {
      if (r.status === 401) { setState('login'); return }
      if (!r.ok) { setState('error'); return }
      const d = await r.json()
      setRows(d.requests ?? []); setLoadedAt(new Date()); setState('ready')
    })
    .catch(() => setState('error')), [])
  const load = fetchRows

  useEffect(() => { fetchRows() }, [fetchRows])

  const logout = async () => { await fetch('/api/shared/aid/logout', { method: 'POST' }).catch(() => {}); setRows([]); setState('login') }

  const counts = useMemo(() => {
    const c = Object.fromEntries(ST_ORDER.map(k => [k, 0])) as Record<DisplayStatus, number>
    for (const r of rows) c[r.status]++
    return c
  }, [rows])
  // 🔴 13.12.2026: סכום נפרד לכל מטבע — לא מחברים דולרים לשקלים
  const approvedSum = useMemo(() => rows.reduce((s, r) => s + (r.currency !== 'USD' ? (r.approved ?? 0) : 0), 0), [rows])
  const approvedUsd = useMemo(() => rows.reduce((s, r) => s + (r.currency === 'USD' ? (r.approved ?? 0) : 0), 0), [rows])
  const types = useMemo(() => [...new Set(rows.map(r => r.type))].sort(), [rows])

  const list = useMemo(() => {
    const needle = q.trim(); const digits = needle.replace(/\D/g, '')
    return rows.filter(r => {
      if (fil && r.status !== fil) return false
      if (type && r.type !== type) return false
      if (!needle) return true
      if (r.name.includes(needle)) return true
      return !!digits && (String(r.no ?? '').includes(digits) || (digits.length >= 4 && r.idNumber.includes(digits)))
    })
  }, [rows, fil, type, q])

  const columns = useMemo<Column<AidView>[]>(() => [
    { key: 'no', header: 'מס׳', kind: 'number', value: r => r.no ?? 0, render: r => <span className="tabular-nums text-slate-500">{r.no ?? '—'}</span>, weight: 0.5 },
    { key: 'name', header: 'שם', value: r => r.name, render: r => <b className="font-semibold">{r.name || 'ללא שם'}</b>, weight: 1.4 },
    { key: 'idNumber', header: 'מספר זהות', value: r => r.idNumber, render: r => <span className="tabular-nums">{r.idNumber || '—'}</span> },
    { key: 'phone', header: 'טלפון', value: r => r.phone, render: r => <span className="tabular-nums" dir="ltr">{r.phone || '—'}</span> },
    { key: 'city', header: 'עיר', filterable: true, value: r => r.city, def: false },
    { key: 'type', header: 'סוג', filterable: true, value: r => r.type, render: r => r.type },
    { key: 'source', header: 'מקור', filterable: true, value: r => r.source, render: r => r.source },
    { key: 'createdAt', header: 'הוגשה', kind: 'date', value: r => r.createdAt, render: r => <span className="tabular-nums">{fmtDate(r.createdAt)}</span> },
    { key: 'requested', header: 'סכום מבוקש', kind: 'number', value: r => r.requested ?? 0, render: r => <span className="tabular-nums">{r.requested ? fmtMoney(r.requested) : '—'}</span> },
    { key: 'status', header: 'סטטוס', value: r => ST[r.status], render: r => <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${PILL[r.status]}`}>{ST[r.status]}</span> },
    { key: 'approved', header: 'סכום מאושר', kind: 'number', value: r => r.approved ?? 0, render: r => <span className="font-bold tabular-nums text-emerald-700">{r.approved ? aidMoney(r.approved, r.currency) : ''}</span> },
    { key: 'sentToManagerAt', header: 'נשלחה למנהל', kind: 'date', value: r => r.sentToManagerAt ?? '', render: r => <span className="tabular-nums">{fmtDate(r.sentToManagerAt)}</span>, def: false },
    { key: 'answeredAt', header: 'נשלחה תשובה', kind: 'date', value: r => r.answeredAt ?? '', render: r => <span className="tabular-nums">{fmtDate(r.answeredAt)}</span> },
    { key: 'bank', header: 'בנק', value: r => r.bank, render: r => r.bank, def: false },
    { key: 'branch', header: 'סניף', value: r => r.branch, render: r => r.branch, def: false },
    { key: 'account', header: 'חשבון', value: r => r.account, render: r => <span className="tabular-nums" dir="ltr">{r.account}</span>, def: false },
  ], [])

  if (state === 'loading') return <div className="grid min-h-screen place-items-center"><Loader2 className="animate-spin text-slate-400" /></div>
  if (state === 'login') return <Login onDone={() => { setState('loading'); void load() }} />
  if (state === 'error') return (
    <div className="grid min-h-screen place-items-center p-6 text-center" dir="rtl">
      <div><p className="mb-3 text-slate-700">לא הצלחנו לטעון את הנתונים.</p><button onClick={() => { setState('loading'); void load() }} className="rounded-xl bg-navy px-4 py-2 text-sm font-bold text-white">נסו שוב</button></div>
    </div>
  )

  return (
    <div className="min-h-screen bg-slate-50 p-4 lg:p-8" dir="rtl">
      <div className="mx-auto max-w-7xl">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-navy">בקשות סיוע</h1>
            <p className="text-sm text-slate-500">תצוגה בלבד{loadedAt ? ` · עודכן ${loadedAt.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}` : ''}</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => void load()} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700"><RefreshCw size={14} />רענון</button>
            <button onClick={logout} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700"><LogOut size={14} />יציאה</button>
          </div>
        </header>

        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-9">
          <button onClick={() => setFil('')} aria-pressed={fil === ''}
            className={`rounded-2xl border bg-white p-3 text-right ${fil === '' ? 'border-navy ring-1 ring-navy' : 'border-slate-200'}`}>
            <span className="block text-xs text-slate-500">כל הבקשות</span><span className="text-xl font-extrabold tabular-nums">{rows.length}</span>
          </button>
          {ST_ORDER.map(k => (
            <button key={k} onClick={() => setFil(fil === k ? '' : k)} aria-pressed={fil === k}
              className={`rounded-2xl border bg-white p-3 text-right ${fil === k ? 'border-navy ring-1 ring-navy' : 'border-slate-200'}`}>
              <span className="block text-xs text-slate-500">{ST[k]}</span><span className="text-xl font-extrabold tabular-nums">{counts[k]}</span>
            </button>
          ))}
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-right">
            <span className="block text-xs text-emerald-700">סה״כ אושר</span><span className="text-lg font-extrabold tabular-nums text-emerald-800">{fmtMoney(approvedSum)}</span>
            {approvedUsd > 0 && <span className="block text-sm font-extrabold tabular-nums text-emerald-800">{aidMoney(approvedUsd, 'USD')}</span>}
          </div>
        </div>

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[240px] flex-1">
            <Search size={15} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="שם, תעודת זהות או מספר בקשה"
              className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-9 pl-3 text-sm outline-none focus:border-navy" />
          </div>
          <select value={type} onChange={e => setType(e.target.value)} aria-label="סוג" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="">כל הסוגים</option>
            {types.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <span className="text-sm text-slate-500">{list.length} בקשות</span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white">
          <DataTable data={list} columns={columns} tableId="shared-aid" emptyMessage="אין בקשות להצגה" />
        </div>
      </div>
    </div>
  )
}
