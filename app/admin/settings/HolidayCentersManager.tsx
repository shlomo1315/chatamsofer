'use client'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { Loader2, MapPin, Plus, Trash2, Check, X, Search, FileSpreadsheet, ChevronDown, Pencil, Building2 } from 'lucide-react'
import { REGIONS, type RegionKey } from '@/lib/holidayCenterPick'
import { groupByCity, cityKey, tidyCity } from '@/lib/holidayCenterCities'
import HolidayCentersImport from './HolidayCentersImport'

// ─────────────────────────────────────────────────────────────────────────────
// ניהול מוקדי החלוקה לחגים — לפי עיר, עם עריכה בשורה.
//
// 🔴 מאגר גלובלי שנשמר מחג לחג — נפרד לחלוטין מבתי ההחלמה ומ-card_centers
// של היולדות. אין ביניהם שום קשר.
//
// ⚠️ ניתן לעריכה תמיד, גם באמצע חלוקה פעילה: כתובת שהשתנתה חייבת להגיע
// לשובר שטרם נשלח.
// ⚠️ מחיקה היא באישור בתוך הדף (לא window.confirm: דפדפנים חוסמים אותו בשקט).
// ─────────────────────────────────────────────────────────────────────────────

interface Center {
  id: string
  city: string
  name: string
  address: string | null
  phone: string | null
  hours: string | null
  region: string
  capacity: number | null
  is_active: boolean
  sort_order: number
}

type Draft = Omit<Center, 'id'> & { id: string }
type Note = { ok: boolean; text: string }

const BLANK: Omit<Center, 'id' | 'city'> = {
  name: '', address: '', phone: '', hours: '', region: 'center', capacity: null, is_active: true, sort_order: 0,
}

const CITY_CHANGED = ' רשימת הערים בטלפון השתנתה: אם יש הקלטה של תפריט הערים, כדאי להקליט אותה מחדש.'

const field = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-line'
const label = 'text-[11px] font-bold text-slate-600'

export default function HolidayCentersManager() {
  const [centers, setCenters] = useState<Center[] | null>(null)
  const [note, setNote] = useState<Note | null>(null)
  const [query, setQuery] = useState('')
  const [openKey, setOpenKey] = useState<string | null>(null)
  /** שינויים שלא נשמרו, לפי id (שורה חדשה: מזהה שמתחיל ב-new-). */
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<{ key: string; from: string; to: string } | null>(null)
  const [newCity, setNewCity] = useState<(Draft & { city: string }) | null>(null)
  const [importing, setImporting] = useState(false)
  const seq = useRef(0)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/holiday-centers', { cache: 'no-store' })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'הטעינה נכשלה')
      setCenters(d.centers ?? [])
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'שגיאה' })
      setCenters([])
    }
  }, [])

  // ⚠️ פעם אחת בלבד — תלות ב-load שנוצר מחדש הייתה יורה שליפה בכל רינדור.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void load()
  }, [load])

  const groups = useMemo(() => groupByCity(centers ?? [], query), [centers, query])
  const allCities = useMemo(() => groupByCity(centers ?? []).map(g => g.city), [centers])
  const shownKey = openKey ?? (query.trim() && groups.length === 1 ? cityKey(groups[0].city) : null)

  const patch = (id: string, base: Draft, p: Partial<Draft>) => setDrafts(d => ({ ...d, [id]: { ...(d[id] ?? base), ...p } }))
  const drop = (id: string) => setDrafts(d => { const n = { ...d }; delete n[id]; return n })

  async function saveRow(d: Draft) {
    const isNew = d.id.startsWith('new-')
    if (!tidyCity(d.city) || !d.name.trim()) { setNote({ ok: false, text: 'עיר ושם המוקד הם שדות חובה' }); return }
    setBusy(d.id); setNote(null)
    try {
      const res = await fetch('/api/admin/holiday-centers', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...d, ...(isNew ? { id: undefined } : {}) }),
      })
      const j = await res.json()
      if (!res.ok) { setNote({ ok: false, text: j.error ?? 'השמירה נכשלה' }); return }
      const cityMoved = isNew || !centers?.some(c => c.id === d.id && cityKey(c.city) === cityKey(d.city))
      drop(d.id)
      await load()
      setNote({ ok: true, text: `"${d.name.trim()}" נשמר.${cityMoved ? CITY_CHANGED : ''}` })
    } catch { setNote({ ok: false, text: 'שגיאת רשת' }) } finally { setBusy(null) }
  }

  async function removeRow(c: Center) {
    setBusy(c.id); setNote(null); setConfirmDel(null)
    try {
      const res = await fetch(`/api/admin/holiday-centers?id=${encodeURIComponent(c.id)}`, { method: 'DELETE' })
      const j = await res.json()
      if (!res.ok) { setNote({ ok: false, text: j.error ?? 'המחיקה נכשלה' }); return }
      await load()
      // ⚠️ מוקד שכבר נבחר מושבת ולא נמחק — נאמר למשתמש מה קרה בפועל.
      setNote(j.deactivated
        ? { ok: true, text: `המוקד הושבת ולא נמחק: ${j.recipients} משפחות כבר נרשמו אליו והשובר שלהן מצביע עליו.` }
        : { ok: true, text: `"${c.name}" נמחק.${CITY_CHANGED}` })
    } catch { setNote({ ok: false, text: 'שגיאת רשת' }) } finally { setBusy(null) }
  }

  async function renameCity() {
    if (!renaming) return
    setBusy('rename'); setNote(null)
    try {
      const res = await fetch('/api/admin/holiday-centers/rename-city', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: renaming.from, to: renaming.to }),
      })
      const j = await res.json()
      if (!res.ok) { setNote({ ok: false, text: j.error ?? 'השינוי נכשל' }); return }
      setRenaming(null); setOpenKey(cityKey(j.to))
      await load()
      setNote({ ok: true, text: `${j.updated} מוקדים הועברו ל"${j.to}"${j.merged ? ' (מוזגו לעיר קיימת)' : ''}.${CITY_CHANGED}` })
    } catch { setNote({ ok: false, text: 'שגיאת רשת' }) } finally { setBusy(null) }
  }

  function addRow(city: string, region: string) {
    const id = `new-${++seq.current}`
    setDrafts(d => ({ ...d, [id]: { id, city, ...BLANK, region } }))
  }

  async function saveNewCity() {
    if (!newCity) return
    const k = cityKey(newCity.city)
    // עיר שכבר קיימת (גם בכתיב אחר): לא יוצרים כפילות — פותחים אותה, והמוקד נוסף אליה.
    const exists = allCities.find(c => cityKey(c) === k)
    await saveRow({ ...newCity, city: exists ?? newCity.city })
    setNewCity(null); setOpenKey(k)
  }

  if (centers === null) {
    return <div className="flex items-center gap-2 py-6 text-sm text-slate-500">
      <Loader2 size={16} className="animate-spin" /> טוען מוקדים…
    </div>
  }

  const existingNew = newCity && allCities.find(c => cityKey(c) === cityKey(newCity.city))

  const renderRow = (c: Center | Draft) => {
    const d = drafts[c.id]
    const v: Draft = d ?? { ...c }
    const isNew = c.id.startsWith('new-')
    const dirty = isNew || !!d
    const set = (p: Partial<Draft>) => patch(c.id, v, p)
    return (
      <div key={c.id} className={`rounded-xl border p-3 ${v.is_active ? 'border-slate-200 bg-white' : 'border-slate-200 bg-slate-50'}`}>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <label className="flex flex-col gap-1">
            <span className={label}>שם המוקד *</span>
            <input value={v.name} onChange={e => set({ name: e.target.value })} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>כתובת</span>
            <input value={v.address ?? ''} onChange={e => set({ address: e.target.value })} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>ימים ושעות (מופיע בשובר)</span>
            <input value={v.hours ?? ''} onChange={e => set({ hours: e.target.value })} placeholder="יום ג' 10:00–14:00" className={field} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>טלפון</span>
            <input value={v.phone ?? ''} onChange={e => set({ phone: e.target.value })} dir="ltr" className={field} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>תקרה (ריק = ללא הגבלה)</span>
            <input type="number" min={0} value={v.capacity ?? ''}
              onChange={e => set({ capacity: e.target.value === '' ? null : Number(e.target.value) })} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>העברה לעיר אחרת</span>
            <input value={v.city} list="hc-cities" onChange={e => set({ city: e.target.value })} className={field} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>אזור (לתפריט הטלפוני)</span>
            <select value={v.region} onChange={e => set({ region: e.target.value })} className={field}>
              {(Object.keys(REGIONS) as RegionKey[]).map(k => <option key={k} value={k}>{REGIONS[k]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={label}>מספר העיר בטלפון (הקשה)</span>
            <input type="number" min={1} value={v.sort_order} onChange={e => set({ sort_order: Number(e.target.value) })} className={field} />
          </label>
          <label className="flex items-center gap-2 self-end pb-1.5 text-sm font-bold text-slate-700">
            <input type="checkbox" checked={v.is_active} onChange={e => set({ is_active: e.target.checked })} /> פעיל
          </label>
        </div>
        <div className="mt-3 flex items-center gap-2">
          {dirty && (
            <>
              <button type="button" onClick={() => void saveRow(v)} disabled={busy === c.id}
                className="inline-flex items-center gap-1.5 rounded-lg bg-navy px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">
                {busy === c.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} שמירה
              </button>
              <button type="button" onClick={() => drop(c.id)} className="text-xs font-bold text-slate-500 hover:text-slate-700">ביטול</button>
            </>
          )}
          {!isNew && (confirmDel === c.id ? (
            <span className="mr-auto inline-flex items-center gap-2 text-xs font-bold text-rose-700">
              למחוק את המוקד? (מוקד שכבר נבחר מושבת ולא נמחק)
              <button type="button" onClick={() => void removeRow(c as Center)} disabled={busy === c.id}
                className="rounded-lg bg-rose-600 px-2.5 py-1 text-white disabled:opacity-40">כן, למחוק</button>
              <button type="button" onClick={() => setConfirmDel(null)} className="text-slate-500">ביטול</button>
            </span>
          ) : (
            <button type="button" title="מחיקה" onClick={() => setConfirmDel(c.id)} disabled={busy === c.id}
              className="mr-auto rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-rose-300 hover:text-rose-600 disabled:opacity-40">
              <Trash2 size={13} />
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm leading-relaxed text-slate-500">
        מוקדי החלוקה לחגים — <strong>מאגר גלובלי</strong> שנשמר מחג לחג ואינו קשור
        לבתי ההחלמה של היולדות. בוחרים עיר, עורכים ישר בשורה ושומרים.
      </p>

      <datalist id="hc-cities">{allCities.map(c => <option key={c} value={c} />)}</datalist>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
          <Search size={15} className="flex-shrink-0 text-slate-400" />
          <input value={query} onChange={e => setQuery(e.target.value)}
            placeholder="חיפוש לפי עיר או שם מוקד…"
            className="w-full bg-transparent text-sm placeholder:text-slate-400 focus:outline-none" />
          <span className="flex-shrink-0 text-xs text-slate-400">{groups.length} ערים</span>
        </div>
        <button type="button" onClick={() => setNewCity({ id: 'new-city', city: '', ...BLANK })}
          className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-3 py-2 text-xs font-bold text-white hover:bg-navy-dark">
          <Building2 size={14} /> עיר חדשה
        </button>
        <button type="button" onClick={() => setImporting(v => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:border-line-strong">
          <FileSpreadsheet size={14} /> ייבוא מאקסל
        </button>
      </div>

      {importing && <HolidayCentersImport onDone={load} onClose={() => setImporting(false)} />}

      {note && (
        <p role="status" className={`flex items-start gap-1.5 rounded-xl border px-3 py-2 text-sm ${
          note.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
          {note.ok ? <Check size={15} className="mt-0.5 flex-shrink-0" /> : <X size={15} className="mt-0.5 flex-shrink-0" />} {note.text}
        </p>
      )}

      {newCity && (
        <div className="rounded-xl border border-line bg-sand/60 p-4">
          <h4 className="mb-3 text-sm font-extrabold text-navy-dark">עיר חדשה, עם המוקד הראשון שלה</h4>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className={label}>שם העיר *</span>
              <input value={newCity.city} list="hc-cities" onChange={e => setNewCity({ ...newCity, city: e.target.value })} className={field} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={label}>שם המוקד *</span>
              <input value={newCity.name} onChange={e => setNewCity({ ...newCity, name: e.target.value })} className={field} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={label}>אזור (לתפריט הטלפוני)</span>
              <select value={newCity.region} onChange={e => setNewCity({ ...newCity, region: e.target.value })} className={field}>
                {(Object.keys(REGIONS) as RegionKey[]).map(k => <option key={k} value={k}>{REGIONS[k]}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className={label}>כתובת</span>
              <input value={newCity.address ?? ''} onChange={e => setNewCity({ ...newCity, address: e.target.value })} className={field} />
            </label>
            <label className="flex flex-col gap-1">
              <span className={label}>ימים ושעות (מופיע בשובר)</span>
              <input value={newCity.hours ?? ''} onChange={e => setNewCity({ ...newCity, hours: e.target.value })} className={field} />
            </label>
          </div>
          {existingNew && (
            <p className="mt-2 text-xs font-bold text-amber-800">העיר &quot;{existingNew}&quot; כבר קיימת: המוקד יתווסף אליה ולא תיווצר עיר כפולה.</p>
          )}
          <div className="mt-3 flex items-center gap-2">
            <button type="button" onClick={() => void saveNewCity()} disabled={busy === newCity.id}
              className="inline-flex items-center gap-1.5 rounded-lg bg-navy px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">
              {busy === newCity.id ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} שמירה
            </button>
            <button type="button" onClick={() => setNewCity(null)} className="text-xs font-bold text-slate-500 hover:text-slate-700">ביטול</button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-2">
        {groups.map(g => {
          const k = cityKey(g.city)
          const open = shownKey === k
          const newRows = Object.values(drafts).filter(d => d.id.startsWith('new-') && cityKey(d.city) === k)
          return (
            <section key={k} className="rounded-xl border border-slate-200 bg-white">
              <div className="flex flex-wrap items-center gap-2 p-3">
                <button type="button" aria-expanded={open} onClick={() => setOpenKey(open ? null : k)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-right">
                  <ChevronDown size={16} className={`flex-shrink-0 text-slate-400 transition-transform ${open ? '' : '-rotate-90'}`} />
                  <span className="truncate text-sm font-extrabold text-slate-800">{g.city}</span>
                  <span className="flex-shrink-0 text-xs text-slate-500">
                    {g.active} פעילים{g.centers.length !== g.active ? ` מתוך ${g.centers.length}` : ''}
                  </span>
                  <span className="hidden flex-shrink-0 items-center gap-1 text-[11px] text-slate-400 sm:inline-flex">
                    <MapPin size={11} /> {REGIONS[g.region as RegionKey] ?? g.region}
                  </span>
                </button>
                <button type="button" title="שינוי שם העיר" onClick={() => setRenaming({ key: k, from: g.city, to: g.city })}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:border-line-strong hover:text-navy-dark">
                  <Pencil size={13} />
                </button>
                <button type="button" onClick={() => { setOpenKey(k); addRow(g.city, g.region) }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:border-line-strong">
                  <Plus size={13} /> הוסף מוקד
                </button>
              </div>

              {renaming?.key === k && (
                <div className="mx-3 mb-3 flex flex-col gap-2 rounded-xl border border-line bg-sand/60 p-3">
                  <label className="flex flex-col gap-1">
                    <span className={label}>שם חדש לעיר (כל {g.centers.length} המוקדים שלה יעברו אליו)</span>
                    <input value={renaming.to} list="hc-cities" onChange={e => setRenaming({ ...renaming, to: e.target.value })} className={field} />
                  </label>
                  {cityKey(renaming.to) !== k && allCities.some(c => cityKey(c) === cityKey(renaming.to)) && (
                    <p className="text-xs font-bold text-amber-800">זו עיר קיימת: המוקדים יתמזגו אליה.</p>
                  )}
                  <p className="text-xs text-slate-500">משפחות ושוברים קיימים לא נפגעים, כי הם מצביעים על המוקד ולא על שם העיר.</p>
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => void renameCity()}
                      disabled={busy === 'rename' || !tidyCity(renaming.to) || tidyCity(renaming.to) === g.city}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-navy px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40">
                      {busy === 'rename' ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} שינוי שם
                    </button>
                    <button type="button" onClick={() => setRenaming(null)} className="text-xs font-bold text-slate-500 hover:text-slate-700">ביטול</button>
                  </div>
                </div>
              )}

              {open && (
                <div className="flex flex-col gap-2 border-t border-slate-100 p-3">
                  {g.centers.map(renderRow)}
                  {newRows.map(renderRow)}
                </div>
              )}
            </section>
          )
        })}
      </div>

      {!groups.length && (
        <p className="py-8 text-center text-sm text-slate-400">
          {query ? 'לא נמצאו ערים או מוקדים התואמים לחיפוש' : 'טרם הוגדרו מוקדים'}
        </p>
      )}
    </div>
  )
}
