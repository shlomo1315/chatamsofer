'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import VoicesPanel from './VoicesPanel'
import type { TlVoiceState, VoiceMap } from '@/lib/matchmaker/conferenceVoices'
import { matchesSearch, playableUrl, type ConfRegistration } from '@/lib/matchmaker/conference'
import { useTablePagination } from '@/lib/useTablePagination'
import Pagination from '@/components/ui/Pagination'

const API = '/api/admin/matchmaker-grants/conference'
const inputCls = 'h-10 rounded-lg border border-line bg-white px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold/40'
const btnCls = 'h-10 px-4 inline-flex items-center gap-2 rounded-lg font-bold text-sm'
const fmtAt = (s: string) => new Date(s).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })

// הקלטה: נגן אם יש כתובת להשמעה, אחרת נתיב הקובץ כפי שטכנוליין החזירה. בשורה מתחת, השם בכתב שהוזן ידנית.
function Recording({ audio, text }: { audio: string; text: string }) {
  const url = playableUrl(audio)
  return (
    <div className="space-y-1">
      {url ? <audio controls preload="none" src={url} className="h-8 w-full max-w-[200px]" aria-label="הקלטה" />
        : audio ? <span className="text-xs text-ink-soft break-all">הקלטה נשמרה: {audio}</span> : <span className="text-ink-soft">—</span>}
      {text && <div>{text}</div>}
    </div>
  )
}

export default function ConferenceTab({ canEdit }: { canEdit: boolean }) {
  const [rows, setRows] = useState<ConfRegistration[]>([])
  const [voices, setVoices] = useState<VoiceMap>({})
  const [tl, setTl] = useState<TlVoiceState | null>(null)
  // 🔴 (02.12) שתי לשוניות: הנרשמים (ברירת מחדל) והקלטות המערכת. עד היום 13 כרטיסי
  // ההקלטות ישבו מעל הטבלה ודחפו את רשימת הנרשמים אל מחוץ למסך.
  const [view, setView] = useState<'list' | 'voices'>('list')
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [editing, setEditing] = useState<ConfRegistration | null>(null)
  const [draft, setDraft] = useState({ phone: '', name_text: '', city_text: '' })

  const load = useCallback(async () => {
    const res = await fetch(API, { cache: 'no-store' })
    if (!res.ok) { setError('שגיאה בטעינת הנרשמים'); return }
    const d = await res.json()
    setError(''); setRows(d.registrations); setVoices(d.voices ?? {}); setTl(d.tl ?? null); setLoaded(true)
  }, [])
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t) }, [load])

  const shown = useMemo(() => rows.filter(r => matchesSearch(r, q)), [rows, q])
  // מספור לפי סדר ההרשמה (הראשון שנרשם = 1), קבוע גם בחיפוש ובדפדוף
  const seq = useMemo(() => {
    const byTime = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))
    return new Map(byTime.map((r, i) => [r.id, i + 1]))
  }, [rows])
  const pg = useTablePagination(shown, { resetKey: q })

  async function send(url: string, method: string, body?: unknown) {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    if (!res.ok) { setError((await res.json().catch(() => null))?.error ?? 'הפעולה נכשלה'); return false }
    setError(''); await load(); return true
  }

  function openEdit(r: ConfRegistration) { setEditing(r); setDraft({ phone: r.phone, name_text: r.name_text, city_text: r.city_text }) }
  async function save() {
    if (editing && await send(`${API}/registrations/${editing.id}`, 'PATCH', draft)) setEditing(null)
  }
  async function remove(r: ConfRegistration) {
    if (!window.confirm(`למחוק את הנרשם ${r.phone}?`)) return
    await send(`${API}/registrations/${r.id}`, 'DELETE')
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="רישום לכנס" className="flex gap-1 border-b border-line">
        {([['list', `נרשמים (${rows.length})`], ['voices', 'הקלטות המערכת']] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
            className={`px-4 py-2.5 text-sm font-bold border-b-2 -mb-px ${view === k ? 'border-gold text-navy' : 'border-transparent text-ink-soft hover:text-navy'}`}>
            {label}
          </button>
        ))}
      </div>

      {error && <div role="alert" className="rounded-lg bg-red-50 text-red-700 px-4 py-2 text-sm">{error}</div>}

      {view === 'voices' && <VoicesPanel voices={voices} tl={tl} canEdit={canEdit} onChanged={load} />}

      {view === 'list' && <>
      <div className="rounded-xl border border-line bg-paper p-3 flex flex-wrap items-end gap-2">
        <input type="search" className={`${inputCls} flex-1 min-w-0 basis-56`} placeholder="חיפוש: נייד, שם או עיר" value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש חופשי" />
        <span className="text-sm text-ink-soft tabular-nums">{shown.length} מתוך {rows.length} נרשמים</span>
        {canEdit && <a href={`${API}/export`} className={`${btnCls} bg-gold text-navy-dark hover:brightness-105`}><Download className="w-4 h-4" />ייצוא לאקסל</a>}
      </div>

      <div className="md:hidden space-y-3">
        {pg.rows.map(r => (
          <div key={r.id} className="rounded-xl border border-line bg-paper p-3 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2"><b className="tabular-nums text-ink-soft">{seq.get(r.id)}.</b><span className="tabular-nums" dir="ltr">{r.phone}</span></span>
              <span className="text-xs text-ink-soft tabular-nums">{fmtAt(r.created_at)}</span>
            </div>
            <div className="border-t border-line pt-2"><div className="text-xs text-ink-soft">שם</div><Recording audio={r.name_audio} text={r.name_text} /></div>
            <div className="border-t border-line pt-2"><div className="text-xs text-ink-soft">עיר</div><Recording audio={r.city_audio} text={r.city_text} /></div>
            {canEdit && <div className="border-t border-line pt-2">
              <button type="button" onClick={() => openEdit(r)} className="text-navy underline text-[13px] me-3">עריכה</button>
              <button type="button" onClick={() => remove(r)} className="text-red-700 underline text-[13px]">מחיקה</button>
            </div>}
          </div>
        ))}
        {loaded && shown.length === 0 && <div className="rounded-xl border border-line bg-paper px-4 py-10 text-center text-sm text-ink-soft">{rows.length ? 'אין נרשמים שמתאימים לחיפוש.' : 'עוד אין נרשמים לכנס.'}</div>}
      </div>

      <div className="hidden md:block rounded-xl border border-line bg-paper">
        <table className="w-full table-fixed text-sm break-words">
          <thead>
            <tr className="bg-navy text-white text-right">
              <th scope="col" className="px-3 py-3 font-medium w-14">#</th>
              <th scope="col" className="px-3 py-3 font-medium">תאריך ושעה</th>
              <th scope="col" className="px-3 py-3 font-medium">נייד</th>
              <th scope="col" className="px-3 py-3 font-medium">שם</th>
              <th scope="col" className="px-3 py-3 font-medium">עיר</th>
              <th scope="col" className="px-3 py-3 font-medium">תקנון</th>
              {canEdit && <th scope="col" className="px-3 py-3 font-medium"><span className="sr-only">פעולות</span></th>}
            </tr>
          </thead>
          <tbody>
            {pg.rows.map(r => (
              <tr key={r.id} className="border-t border-line align-top">
                <td className="px-3 py-3 tabular-nums font-bold text-ink-soft">{seq.get(r.id)}</td>
                <td className="px-3 py-3 tabular-nums">{fmtAt(r.created_at)}</td>
                <td className="px-3 py-3 tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>{r.phone}</td>
                <td className="px-3 py-3"><Recording audio={r.name_audio} text={r.name_text} /></td>
                <td className="px-3 py-3"><Recording audio={r.city_audio} text={r.city_text} /></td>
                <td className="px-3 py-3">אושר</td>
                {canEdit && <td className="px-3 py-3">
                  <button type="button" onClick={() => openEdit(r)} className="text-navy underline text-[13px] me-3">עריכה</button>
                  <button type="button" onClick={() => remove(r)} className="text-red-700 underline text-[13px]">מחיקה</button>
                </td>}
              </tr>
            ))}
            {loaded && shown.length === 0 && <tr><td colSpan={canEdit ? 7 : 6} className="px-4 py-10 text-center text-ink-soft">{rows.length ? 'אין נרשמים שמתאימים לחיפוש.' : 'עוד אין נרשמים לכנס.'}</td></tr>}
          </tbody>
        </table>
      </div>

      {shown.length > 0 && <Pagination page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} onSize={pg.setSize} />}
      </>}

      {editing && (
        <Modal open onClose={() => setEditing(null)} title="עריכת נרשם">
          <div className="space-y-3">
            <label className="block text-sm">נייד
              <input className={`${inputCls} w-full mt-1`} dir="ltr" value={draft.phone} maxLength={10} inputMode="numeric" onChange={e => setDraft({ ...draft, phone: e.target.value })} /></label>
            <label className="block text-sm">שם בכתב (אופציונלי, לחיפוש ולייצוא)
              <input className={`${inputCls} w-full mt-1`} maxLength={200} value={draft.name_text} onChange={e => setDraft({ ...draft, name_text: e.target.value })} /></label>
            <label className="block text-sm">עיר בכתב (אופציונלי)
              <input className={`${inputCls} w-full mt-1`} maxLength={200} value={draft.city_text} onChange={e => setDraft({ ...draft, city_text: e.target.value })} /></label>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setEditing(null)} className={`${btnCls} border border-line bg-white text-navy`}>ביטול</button>
              <button type="button" onClick={save} className={`${btnCls} bg-navy text-white`}>שמירה</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
