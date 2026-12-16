'use client'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Download, Loader2, MoreHorizontal, Pause, Play, RotateCw, Sparkles } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import VoicesPanel from './VoicesPanel'
import type { TlVoiceState, VoiceMap } from '@/lib/matchmaker/conferenceVoices'
import {
  ATTEND_LABEL, ATTEND_VIA_LABEL, DUP_REASON_LABEL, STATUS_LABEL, attendStatus, cleanTranscript, findDuplicates, hasAudio, matchesSearch, regStatus,
  type AttendStatus, type ConfKind, type ConfRegistration, type ConfStatus, type DupInfo,
} from '@/lib/matchmaker/conference'
import { scrambleBytes, DOC_CIPHER_ID } from '@/lib/docCipher'
import { useTablePagination } from '@/lib/useTablePagination'
import Pagination from '@/components/ui/Pagination'
import { isWebRegistration } from '@/lib/matchmaker/conferenceWeb'
import type { AttendState } from '@/lib/matchmaker/conferenceAttend'

const API = '/api/admin/matchmaker-grants/conference'
const inputCls = 'h-10 rounded-lg border border-line bg-white px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold/40'
const btnCls = 'h-10 px-4 inline-flex items-center gap-2 rounded-lg font-bold text-sm disabled:opacity-50'
/** שדה בטבלה: נראה כטקסט עד ריחוף/מיקוד, כדי שהטבלה לא תהיה רשת של תיבות */
const cellInputCls = 'h-9 w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 text-sm font-medium text-ink hover:border-line focus:border-navy focus:bg-white focus:outline-none focus:ring-2 focus:ring-gold/40 placeholder:text-ink-soft/70 placeholder:font-normal'
const menuItemCls = 'w-full text-right px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50'
const fmtAt = (s: string) => new Date(s).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })

type Filter = 'all' | 'review' | 'approved' | 'waiting' | 'dups'
type Draft = { name: string; city: string }
type AttendFilter = 'any' | AttendStatus

// ── אישור השתתפות (16.12): תג גדול לכל נרשם ──
const ATTEND_CLS: Record<AttendStatus, string> = {
  yes: 'bg-emerald-600 text-white',
  no: 'bg-red-600 text-white',
  no_answer: 'bg-amber-100 text-amber-900 border border-amber-300',
  not_sent: 'bg-slate-100 text-slate-600',
}

function AttendBadge({ r }: { r: ConfRegistration }) {
  const s = attendStatus(r)
  const when = r.attend_at ? fmtAt(r.attend_at) : r.attend_called_at && s === 'no_answer' ? `נשלח ${fmtAt(r.attend_called_at)}` : ''
  return (
    <div title={[r.attend_via ? ATTEND_VIA_LABEL[r.attend_via] : '', when].filter(Boolean).join(' · ')}>
      <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-extrabold ${ATTEND_CLS[s]}`}>
        {s === 'yes' && <Check className="w-3.5 h-3.5" aria-hidden />}{ATTEND_LABEL[s]}
      </span>
      {r.attend_at && <div className="mt-0.5 text-[11px] text-ink-soft tabular-nums whitespace-nowrap">{fmtAt(r.attend_at)}</div>}
    </div>
  )
}

const STATUS_CLS: Record<ConfStatus, string> = {
  pending: 'bg-slate-100 text-slate-700',
  error: 'bg-red-50 text-red-700',
  review: 'bg-amber-50 text-amber-800',
  approved: 'bg-emerald-50 text-emerald-800',
}

function StatusBadge({ r }: { r: ConfRegistration }) {
  const s = regStatus(r)
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${STATUS_CLS[s]}`}>
      {s === 'approved' && <Check className="w-3.5 h-3.5" aria-hidden />}
      {s === 'pending' && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />}
      {STATUS_LABEL[s]}
    </span>
  )
}

/** כפול חשוד: מספרי השורות המקבילות. לחיצה מציגה את כל הכפולים זה ליד זה. */
function DupBadge({ d, seq, onShow }: { d?: DupInfo; seq: Map<string, number>; onShow: () => void }) {
  if (!d) return null
  const nums = d.others.map((id) => seq.get(id)).filter(Boolean).join(', ')
  return (
    <button type="button" onClick={onShow} title={d.reasons.map((x) => DUP_REASON_LABEL[x]).join(' · ')}
      className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold bg-orange-50 text-orange-800 border border-orange-200 hover:border-orange-400">
      כפול חשוד: #{nums}
    </button>
  )
}

/** נרשם דרך האתר (קישור /kenes) ולא בטלפון: אין הקלטה, השם והעיר הוקלדו. */
function WebBadge({ r }: { r: ConfRegistration }) {
  if (!isWebRegistration(r)) return null
  return <span className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold bg-sky-50 text-sky-800">אתר</span>
}

// ── נגן יחיד לכל המסך: השמעה חדשה עוצרת את הקודמת ──
// 🔴 JSON מעורבל ולא <audio src>: נטפרי חוסם תגובת קובץ אודיו (lib/docCipher).
function usePlayer(onError: (m: string) => void) {
  const ref = useRef<HTMLAudioElement | null>(null)
  const [loaded, setLoaded] = useState<string | null>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const [loading, setLoading] = useState<string | null>(null)
  useEffect(() => () => { ref.current?.pause() }, [])

  async function toggle(id: string, kind: ConfKind) {
    const key = `${id}:${kind}`
    const cur = ref.current
    if (loaded === key && cur) {
      if (cur.paused) { void cur.play(); setPlaying(key) } else { cur.pause(); setPlaying(null) }
      return
    }
    cur?.pause(); ref.current = null; setLoaded(null); setPlaying(null); setLoading(key)
    try {
      const res = await fetch(`${API}/registrations/${id}/audio?kind=${kind}`, { cache: 'no-store' })
      const p = await res.json().catch(() => null)
      if (!res.ok || !p?.data) throw new Error(p?.error ?? 'ההשמעה נכשלה')
      const bin = atob(p.data)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      if (p.enc === DOC_CIPHER_ID) scrambleBytes(bytes)
      const a = new Audio(URL.createObjectURL(new Blob([bytes], { type: p.contentType || 'audio/mpeg' })))
      a.onended = () => setPlaying((x) => (x === key ? null : x))
      a.onerror = () => { setPlaying(null); setLoaded(null); onError('הדפדפן לא הצליח לנגן את ההקלטה') }
      ref.current = a; setLoaded(key)
      await a.play(); setPlaying(key)
    } catch (e) {
      onError(e instanceof Error ? e.message : 'ההשמעה נכשלה')
    } finally { setLoading(null) }
  }
  return { toggle, playing, loading }
}

type Player = ReturnType<typeof usePlayer>

function PlayButton({ r, kind, player }: { r: ConfRegistration; kind: ConfKind; player: Player }) {
  const key = `${r.id}:${kind}`
  const label = kind === 'name' ? 'השם' : 'העיר'
  if (!hasAudio(r, kind)) return <span className="w-8 h-8 shrink-0" aria-hidden />
  const isPlaying = player.playing === key
  return (
    <button type="button" onClick={() => player.toggle(r.id, kind)} disabled={player.loading === key}
      aria-label={isPlaying ? `עצירת הקלטת ${label}` : `השמעת הקלטת ${label}`} title={`השמעת הקלטת ${label}`}
      className={`w-8 h-8 shrink-0 rounded-full inline-flex items-center justify-center border ${isPlaying ? 'bg-navy text-white border-navy' : 'bg-white text-navy border-line hover:border-navy'}`}>
      {player.loading === key ? <Loader2 className="w-4 h-4 animate-spin" /> : isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
    </button>
  )
}

/** שדה אחד (שם או עיר): נגן, הערך הסופי לעריכה, ומתחת — מה ש-ElevenLabs שמע. */
function FieldCell({ r, kind, value, onChange, onEnter, canEdit, player }: {
  r: ConfRegistration; kind: ConfKind; value: string; onChange: (v: string) => void; onEnter: () => void
  canEdit: boolean; player: Player
}) {
  const transcript = r[`${kind}_transcript`]
  const suggested = kind === 'city' ? r.city_suggested : ''
  const label = kind === 'name' ? 'שם' : 'עיר'
  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-1.5">
        <PlayButton r={r} kind={kind} player={player} />
        {canEdit
          ? <input className={cellInputCls} value={value} maxLength={200} aria-label={`${label} — ${r.phone}`}
              placeholder={transcript === null ? 'ממתין לתמלול…' : `הקלידו ${label}`}
              onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onEnter() }} />
          : <span className="font-medium">{value || '—'}</span>}
      </div>
      {transcript === '' && !value.trim() && <div className="text-[11px] text-amber-800 pr-10">לא זוהה דיבור — האזינו והקלידו</div>}
      {transcript && cleanTranscript(transcript) !== value.trim() && (
        <div className="text-[11px] text-ink-soft break-words pr-10">נשמע: «{transcript}»</div>
      )}
      {canEdit && suggested && suggested !== value.trim() && (
        <button type="button" onClick={() => onChange(suggested)} className="text-[11px] text-navy underline inline-flex items-center gap-1 mr-10">
          <Sparkles className="w-3 h-3" aria-hidden />להחליף ביישוב הרשמי: {suggested}
        </button>
      )}
    </div>
  )
}

export default function ConferenceTab({ canEdit }: { canEdit: boolean }) {
  const [rows, setRows] = useState<ConfRegistration[]>([])
  const [voices, setVoices] = useState<VoiceMap>({})
  const [tl, setTl] = useState<TlVoiceState | null>(null)
  const [transcribing, setTranscribing] = useState(false)
  // 🔴 (02.12) שתי לשוניות: הנרשמים (ברירת מחדל) והקלטות המערכת.
  const [view, setView] = useState<'list' | 'voices'>('list')
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [attendFilter, setAttendFilter] = useState<AttendFilter>('any')
  const [attend, setAttend] = useState<AttendState>({ open: false })
  const [testPhone, setTestPhone] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [editing, setEditing] = useState<ConfRegistration | null>(null)
  const [phoneDraft, setPhoneDraft] = useState('')
  const player = usePlayer(setError)

  const load = useCallback(async () => {
    const res = await fetch(API, { cache: 'no-store' })
    if (!res.ok) { setError('שגיאה בטעינת הנרשמים'); return }
    const d = await res.json()
    setRows(d.registrations); setVoices(d.voices ?? {}); setTl(d.tl ?? null); setTranscribing(!!d.transcribing); setAttend(d.attend ?? { open: false }); setLoaded(true)
  }, [])
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t) }, [load])

  const counts = useMemo(() => {
    const c = { all: rows.length, review: 0, approved: 0, waiting: 0 }
    for (const r of rows) {
      const s = regStatus(r)
      if (s === 'approved') c.approved++; else if (s === 'review') c.review++; else c.waiting++
    }
    return c
  }, [rows])

  // כל עוד יש ממתינים לתמלול — רענון כל 4 שניות (התמלול רץ ברקע בשרת)
  const pendingCount = useMemo(() => rows.filter((r) => regStatus(r) === 'pending').length, [rows])
  useEffect(() => {
    if (!pendingCount && !transcribing) return
    const t = setInterval(load, 4000)
    return () => clearInterval(t)
  }, [pendingCount, transcribing, load])

  const dups = useMemo(() => findDuplicates(rows), [rows])
  const shown = useMemo(() => {
    const list = rows.filter((r) => {
      if (!matchesSearch(r, q)) return false
      if (attendFilter !== 'any' && attendStatus(r) !== attendFilter) return false
      if (filter === 'dups') return dups.has(r.id)
      const s = regStatus(r)
      if (filter === 'review') return s === 'review'
      if (filter === 'approved') return s === 'approved'
      if (filter === 'waiting') return s === 'pending' || s === 'error'
      return true
    })
    // בכפולים: כל קבוצה ברצף, לפי סדר ההרשמה בתוכה
    if (filter === 'dups') list.sort((a, b) => dups.get(a.id)!.group - dups.get(b.id)!.group || a.created_at.localeCompare(b.created_at))
    return list
  }, [rows, q, filter, dups, attendFilter])
  const attendCounts = useMemo(() => {
    const c: Record<AttendStatus, number> = { yes: 0, no: 0, no_answer: 0, not_sent: 0 }
    for (const r of rows) c[attendStatus(r)]++
    return c
  }, [rows])
  // מספור לפי סדר ההרשמה (הראשון שנרשם = 1), קבוע גם בחיפוש ובדפדוף
  const seq = useMemo(() => {
    const byTime = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))
    return new Map(byTime.map((r, i) => [r.id, i + 1]))
  }, [rows])
  const pg = useTablePagination(shown, { resetKey: `${q}|${filter}|${attendFilter}` })

  const draftOf = (r: ConfRegistration): Draft => drafts[r.id] ?? { name: r.name_text, city: r.city_text }
  const isDirty = (r: ConfRegistration) => {
    const d = drafts[r.id]
    return !!d && (d.name.trim() !== r.name_text || d.city.trim() !== r.city_text)
  }
  const setDraft = (r: ConfRegistration, patch: Partial<Draft>) =>
    setDrafts((all) => ({ ...all, [r.id]: { ...draftOf(r), ...patch } }))
  const replaceRow = (next: ConfRegistration) => setRows((all) => all.map((x) => (x.id === next.id ? next : x)))
  const dropDraft = (id: string) => setDrafts((all) => { const n = { ...all }; delete n[id]; return n })

  async function patch(r: ConfRegistration, body: Record<string, unknown>) {
    setBusy(r.id); setError(''); setNotice('')
    try {
      const res = await fetch(`${API}/registrations/${r.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const d = await res.json().catch(() => null)
      if (!res.ok) { setError(d?.error ?? 'השמירה נכשלה'); return false }
      replaceRow(d.registration); dropDraft(r.id); return true
    } finally { setBusy(null) }
  }
  const textsOf = (r: ConfRegistration) => { const d = draftOf(r); return { name_text: d.name.trim(), city_text: d.city.trim() } }
  const save = (r: ConfRegistration) => patch(r, textsOf(r))
  const approve = (r: ConfRegistration) => patch(r, { ...textsOf(r), approve: true })
  const unapprove = (r: ConfRegistration) => patch(r, { approve: false })

  async function retranscribe(r: ConfRegistration) {
    setBusy(r.id); setError(''); setNotice('')
    try {
      const res = await fetch(`${API}/transcribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: r.id }) })
      const d = await res.json().catch(() => null)
      if (!res.ok) { setError(d?.error ?? 'התמלול נכשל'); return }
      replaceRow(d.registration)
      if (!isDirty(r)) dropDraft(r.id)
      setNotice(d.registration.transcribe_error ? '' : 'התמלול עודכן')
      if (d.registration.transcribe_error) setError(d.registration.transcribe_error)
    } finally { setBusy(null) }
  }

  async function transcribeAll() {
    setError(''); setNotice('')
    const res = await fetch(`${API}/transcribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    if (!res.ok) { setError('הפעלת התמלול נכשלה'); return }
    setTranscribing(true); setNotice('התמלול רץ ברקע. המסך מתעדכן מעצמו.')
    await load()
  }

  async function remove(r: ConfRegistration) {
    if (!window.confirm(`למחוק את הנרשם ${r.phone}?`)) return
    const res = await fetch(`${API}/registrations/${r.id}`, { method: 'DELETE' })
    if (!res.ok) { setError('המחיקה נכשלה'); return }
    setRows((all) => all.filter((x) => x.id !== r.id))
  }

  // ── שליחת ההודעה הקולית: ניסיון למספר אחד, או לכולם / למי שלא ענה, רק אחרי חלון אישור ──
  async function sendAttend(mode: 'test' | 'all' | 'unanswered') {
    setError(''); setNotice('')
    const phone = testPhone.replace(/\D/g, '')
    if (mode === 'test' && !/^05\d{8}$/.test(phone)) { setError('נא להזין נייד תקין לשיחת הניסיון'); return }
    const n = mode === 'all' ? rows.length : attendCounts.not_sent + attendCounts.no_answer
    const ask = mode === 'test' ? `לשלוח שיחת ניסיון ל-${phone}?`
      : mode === 'all' ? `לשלוח את ההודעה הקולית לכל ${n} הנרשמים?\nהשיחות יוצאות מיד ואי אפשר לעצור אותן.`
        : `לשלוח שוב את ההודעה ל-${n} נרשמים שעוד לא ענו?`
    if (!window.confirm(ask)) return
    setSending(true)
    try {
      const res = await fetch(`${API}/attend`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true, ...(mode === 'test' ? { test_phone: phone } : {}), ...(mode === 'unanswered' ? { only_unanswered: true } : {}) }),
      })
      const d = await res.json().catch(() => null)
      if (!res.ok) { setError(d?.error ?? 'השליחה נכשלה'); return }
      setNotice(mode === 'test' ? `שיחת ניסיון יצאה ל-${phone}` : `ההודעה יצאה ל-${d.phones} נרשמים`)
      await load()
    } finally { setSending(false) }
  }
  const setAttendManual = (r: ConfRegistration, v: '' | 'yes' | 'no') => patch(r, { attend: v })

  async function savePhone() {
    if (editing && await patch(editing, { phone: phoneDraft.trim() })) setEditing(null)
  }

  function actions(r: ConfRegistration) {
    if (!canEdit) return null
    const s = regStatus(r)
    const dirty = isDirty(r)
    const working = busy === r.id
    const close = (e: React.MouseEvent) => (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open')
    return (
      <div className="flex items-center justify-end gap-1.5">
        {dirty && (
          <button type="button" onClick={() => save(r)} disabled={working}
            className="h-8 px-2.5 rounded-md text-xs font-bold border border-navy text-navy bg-white disabled:opacity-50">שמירה</button>
        )}
        {s !== 'approved' && (
          <button type="button" onClick={() => approve(r)} disabled={working}
            className="h-8 px-2.5 inline-flex items-center gap-1 rounded-md text-xs font-bold bg-emerald-600 text-white disabled:opacity-50">
            {working ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden /> : <Check className="w-3.5 h-3.5" aria-hidden />}{dirty ? 'שמירה ואישור' : 'אישור'}
          </button>
        )}
        <details className="relative">
          <summary aria-label={`פעולות נוספות — ${r.phone}`} title="פעולות נוספות"
            className="list-none [&::-webkit-details-marker]:hidden cursor-pointer w-8 h-8 inline-flex items-center justify-center rounded-md border border-line bg-white text-navy hover:border-navy">
            <MoreHorizontal className="w-4 h-4" aria-hidden />
          </summary>
          <div className="absolute left-0 z-20 mt-1 w-48 rounded-lg border border-line bg-white py-1 shadow-lg text-ink">
            <div className="px-3 pt-1 pb-0.5 text-[11px] font-bold text-ink-soft">השתתפות</div>
            {r.attend !== 'yes' && <button type="button" onClick={(e) => { close(e); void setAttendManual(r, 'yes') }} disabled={working} className={`${menuItemCls} text-emerald-700`}>סימון: מגיע</button>}
            {r.attend !== 'no' && <button type="button" onClick={(e) => { close(e); void setAttendManual(r, 'no') }} disabled={working} className={`${menuItemCls} text-red-700`}>סימון: לא מגיע</button>}
            {r.attend && <button type="button" onClick={(e) => { close(e); void setAttendManual(r, '') }} disabled={working} className={menuItemCls}>ניקוי תשובה</button>}
            <div className="my-1 border-t border-line" />
            {s === 'approved' && <button type="button" onClick={(e) => { close(e); void unapprove(r) }} disabled={working} className={menuItemCls}>ביטול אישור</button>}
            {!isWebRegistration(r) && <button type="button" onClick={(e) => { close(e); void retranscribe(r) }} disabled={working} className={menuItemCls}>תמלול מחדש</button>}
            <button type="button" onClick={(e) => { close(e); setEditing(r); setPhoneDraft(r.phone) }} className={menuItemCls}>עריכת נייד</button>
            <button type="button" onClick={(e) => { close(e); void remove(r) }} className={`${menuItemCls} text-red-700`}>מחיקה</button>
          </div>
        </details>
      </div>
    )
  }

  const cell = (r: ConfRegistration, kind: ConfKind) => (
    <FieldCell r={r} kind={kind} canEdit={canEdit} player={player}
      value={kind === 'name' ? draftOf(r).name : draftOf(r).city}
      onChange={(v) => setDraft(r, kind === 'name' ? { name: v } : { city: v })}
      onEnter={() => { if (isDirty(r)) void save(r) }} />
  )

  const FILTERS: [Filter, string, number][] = [
    ['all', 'הכל', counts.all], ['review', 'לבדיקה', counts.review], ['approved', 'אושרו', counts.approved], ['waiting', 'ממתינים / תקלה', counts.waiting],
    ...(dups.size ? [['dups', 'כפולים חשודים', dups.size] as [Filter, string, number]] : []),
  ]
  const empty = loaded && shown.length === 0
  const emptyText = rows.length ? 'אין נרשמים שמתאימים לסינון.' : 'עוד אין נרשמים לכנס.'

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
      {notice && !error && <div role="status" className="rounded-lg bg-emerald-50 text-emerald-800 px-4 py-2 text-sm">{notice}</div>}

      {view === 'voices' && <VoicesPanel voices={voices} tl={tl} canEdit={canEdit} onChanged={load} />}

      {view === 'list' && <>
        <div className="rounded-xl border-2 border-navy/20 bg-paper p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-base font-extrabold text-navy">אישור השתתפות בכינוס</h3>
            <span className="text-xs text-ink-soft">
              {attend.sentAt ? `ההודעה נשלחה ${fmtAt(attend.sentAt)} ל-${attend.phones ?? '?'} נרשמים · נרשם שמתקשר בחזרה שומע אותה ומקיש 1/2` : 'ההודעה עוד לא נשלחה לנרשמים'}
            </span>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="סינון לפי אישור השתתפות">
            {([['any', 'הכל', rows.length], ['yes', 'אישרו', attendCounts.yes], ['no', 'ביטלו', attendCounts.no], ['no_answer', 'לא ענו', attendCounts.no_answer], ['not_sent', 'טרם נשלח', attendCounts.not_sent]] as [AttendFilter, string, number][]).map(([k, label, n]) => (
              <button key={k} type="button" aria-pressed={attendFilter === k} onClick={() => setAttendFilter(k)}
                className={`h-10 px-4 rounded-lg text-sm font-bold border ${attendFilter === k ? 'bg-navy text-white border-navy' : 'bg-white text-navy border-line hover:border-navy'}`}>
                {label} <span className="tabular-nums text-base">{n}</span>
              </button>
            ))}
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <input className={`${inputCls} w-36`} dir="ltr" inputMode="numeric" maxLength={10} placeholder="05XXXXXXXX" value={testPhone}
                onChange={(e) => setTestPhone(e.target.value)} aria-label="נייד לשיחת ניסיון" />
              <button type="button" onClick={() => sendAttend('test')} disabled={sending} className={`${btnCls} border border-navy bg-white text-navy`}>שיחת ניסיון</button>
              {!attend.sentAt && (
                <button type="button" onClick={() => sendAttend('all')} disabled={sending || !rows.length} className={`${btnCls} bg-navy text-white`}>
                  {sending && <Loader2 className="w-4 h-4 animate-spin" />}שליחה לכל הנרשמים ({rows.length})
                </button>
              )}
              {attend.sentAt && attendCounts.not_sent + attendCounts.no_answer > 0 && (
                <button type="button" onClick={() => sendAttend('unanswered')} disabled={sending} className={`${btnCls} bg-navy text-white`}>
                  {sending && <Loader2 className="w-4 h-4 animate-spin" />}שליחה חוזרת למי שלא ענה ({attendCounts.not_sent + attendCounts.no_answer})
                </button>
              )}
              {attend.testAt && <span className="text-xs text-ink-soft">ניסיון אחרון: {attend.testPhone} · {fmtAt(attend.testAt)}</span>}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-line bg-paper p-3 space-y-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="סינון לפי מצב">
            {FILTERS.map(([k, label, n]) => (
              <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
                className={`h-9 px-3 rounded-full text-sm font-bold border ${filter === k ? 'bg-navy text-white border-navy' : 'bg-white text-navy border-line hover:border-navy'}`}>
                {label} <span className="tabular-nums opacity-80">({n})</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" className={`${inputCls} flex-1 min-w-0 basis-56`} placeholder="חיפוש: נייד, שם או עיר" value={q} onChange={(e) => setQ(e.target.value)} aria-label="חיפוש חופשי" />
            {canEdit && counts.waiting > 0 && (
              <button type="button" onClick={transcribeAll} disabled={transcribing} className={`${btnCls} border border-navy bg-white text-navy`}>
                {transcribing ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCw className="w-4 h-4" />}
                {transcribing ? 'מתמלל…' : `תמלול הממתינים (${counts.waiting})`}
              </button>
            )}
            {canEdit && <a href={`${API}/export`} className={`${btnCls} bg-gold text-navy-dark hover:brightness-105`}><Download className="w-4 h-4" />ייצוא לאקסל</a>}
          </div>
          <p className="text-xs text-ink-soft">
            השם והעיר מתומללים אוטומטית ב-ElevenLabs מיד אחרי ההרשמה בטלפון. נרשמים מהאתר (מסומנים &quot;אתר&quot;) הקלידו בעצמם ואין להם הקלטה. האזינו להקלטה, תקנו אם צריך ולחצו <b>אישור</b>.
            {' '}תיקון ידני לא נדרס בתמלול חוזר.
            {filter === 'dups' && <> <b>כפולים חשודים:</b> אותו שם (גם בסדר הפוך או עם שגיאת תמלול קטנה), או שיחה מנייד של נרשם אחר. שום דבר לא נמחק אוטומטית: בדקו ומחקו את הכפול.</>}
          </p>
        </div>

        {/* נייד */}
        <div className="md:hidden space-y-3">
          {pg.rows.map((r) => (
            <div key={r.id} className="rounded-xl border border-line bg-paper p-3 space-y-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2"><b className="tabular-nums text-ink-soft">{seq.get(r.id)}.</b><span className="tabular-nums" dir="ltr">{r.phone}</span><WebBadge r={r} /><DupBadge d={dups.get(r.id)} seq={seq} onShow={() => setFilter('dups')} /></span>
                <StatusBadge r={r} />
              </div>
              <AttendBadge r={r} />
              <div><div className="text-xs text-ink-soft mb-1">שם</div>{cell(r, 'name')}</div>
              <div><div className="text-xs text-ink-soft mb-1">עיר</div>{cell(r, 'city')}</div>
              <div className="flex items-end justify-between gap-2 border-t border-line pt-2">
                {actions(r)}
                <span className="text-xs text-ink-soft tabular-nums shrink-0">{fmtAt(r.created_at)}</span>
              </div>
            </div>
          ))}
          {empty && <div className="rounded-xl border border-line bg-paper px-4 py-10 text-center text-sm text-ink-soft">{emptyText}</div>}
        </div>

        {/* מחשב */}
        <div className="hidden md:block rounded-xl border border-line bg-paper">
          <table className="w-full table-fixed text-sm break-words">
            <thead>
              <tr className="bg-navy text-white text-right">
                <th scope="col" className="px-3 py-2.5 font-medium w-14">#</th>
                <th scope="col" className="px-2 py-2.5 font-medium">שם</th>
                <th scope="col" className="px-2 py-2.5 font-medium w-[18%]">עיר</th>
                <th scope="col" className="px-3 py-2.5 font-medium w-32">נייד</th>
                <th scope="col" className="px-3 py-2.5 font-medium w-36">השתתפות</th>
                <th scope="col" className="px-3 py-2.5 font-medium w-28">תמלול</th>
                {canEdit && <th scope="col" className="px-3 py-2.5 font-medium w-48 text-left">פעולות</th>}
              </tr>
            </thead>
            <tbody>
              {pg.rows.map((r) => (
                <tr key={r.id} className="border-t border-line align-middle odd:bg-white even:bg-slate-50/60 hover:bg-gold/5">
                  <td className="px-3 py-2 tabular-nums font-bold text-ink-soft whitespace-nowrap">{seq.get(r.id)}</td>
                  <td className="px-2 py-2">{cell(r, 'name')}</td>
                  <td className="px-2 py-2">{cell(r, 'city')}</td>
                  <td className="px-3 py-2">
                    <div className="tabular-nums font-medium whitespace-nowrap" dir="ltr" style={{ textAlign: 'right' }}>{r.phone}</div>
                    <div className="text-[11px] text-ink-soft tabular-nums whitespace-nowrap" title="תאריך ההרשמה">{fmtAt(r.created_at)}</div>
                    {(isWebRegistration(r) || dups.get(r.id)) && <div className="mt-0.5 flex flex-wrap gap-1"><WebBadge r={r} /><DupBadge d={dups.get(r.id)} seq={seq} onShow={() => setFilter('dups')} /></div>}
                  </td>
                  <td className="px-3 py-2"><AttendBadge r={r} /></td>
                  <td className="px-3 py-2">
                    <StatusBadge r={r} />
                    {r.transcribe_error && <div className="mt-0.5 text-[11px] text-red-700 break-words" title={r.transcribe_error}>תקלה בתמלול</div>}
                  </td>
                  {canEdit && <td className="px-3 py-2">{actions(r)}</td>}
                </tr>
              ))}
              {empty && <tr><td colSpan={canEdit ? 7 : 6} className="px-4 py-10 text-center text-ink-soft">{emptyText}</td></tr>}
            </tbody>
          </table>
        </div>

        {shown.length > 0 && <Pagination page={pg.page} size={pg.size} total={pg.total} onPage={pg.setPage} onSize={pg.setSize} />}
      </>}

      {editing && (
        <Modal open onClose={() => setEditing(null)} title="עריכת נייד">
          <div className="space-y-3">
            <label className="block text-sm">נייד
              <input className={`${inputCls} w-full mt-1`} dir="ltr" value={phoneDraft} maxLength={10} inputMode="numeric" onChange={(e) => setPhoneDraft(e.target.value)} /></label>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setEditing(null)} className={`${btnCls} border border-line bg-white text-navy`}>ביטול</button>
              <button type="button" onClick={savePhone} className={`${btnCls} bg-navy text-white`}>שמירה</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
