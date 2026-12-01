'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, Trash2 } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import { matchesSearch, playableUrl, type ConfQuestion, type ConfRegistration } from '@/lib/matchmaker/conference'

const API = '/api/admin/matchmaker-grants/conference'
const inputCls = 'h-10 rounded-lg border border-line bg-white px-3 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-gold/40'
const btnCls = 'h-10 px-4 inline-flex items-center gap-2 rounded-lg font-bold text-sm'
const fmtAt = (s: string) => new Date(s).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', dateStyle: 'short', timeStyle: 'short' })

function Answer({ q, value }: { q: ConfQuestion; value?: string }) {
  if (!value) return <span className="text-ink-soft">—</span>
  const url = q.kind === 'record' ? playableUrl(value) : null
  if (url) return <audio controls preload="none" src={url} className="h-8 max-w-[180px]" aria-label="הקלטה" />
  return <span dir={q.kind === 'digits' ? 'ltr' : undefined} className={q.kind === 'record' ? 'text-xs text-ink-soft break-all' : 'tabular-nums'}>{q.kind === 'record' ? 'הקלטה נשמרה' : value}</span>
}

export default function ConferenceTab({ canEdit }: { canEdit: boolean }) {
  const [questions, setQuestions] = useState<ConfQuestion[]>([])
  const [rows, setRows] = useState<ConfRegistration[]>([])
  const [q, setQ] = useState('')
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [editing, setEditing] = useState<ConfRegistration | null>(null)
  const [draft, setDraft] = useState<{ phone: string; answers: Record<string, string> }>({ phone: '', answers: {} })
  const [showQs, setShowQs] = useState(false)
  const [nq, setNq] = useState({ text: '', kind: 'digits' as 'record' | 'digits', max_digits: 10 })

  const load = useCallback(async () => {
    const res = await fetch(API, { cache: 'no-store' })
    if (!res.ok) { setError('שגיאה בטעינת הנרשמים'); return }
    const d = await res.json()
    setError(''); setQuestions(d.questions); setRows(d.registrations); setLoaded(true)
  }, [])
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t) }, [load])

  const active = useMemo(() => questions.filter(x => x.active), [questions])
  const shown = useMemo(() => rows.filter(r => matchesSearch(r, q)), [rows, q])

  async function send(url: string, method: string, body?: unknown) {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    if (!res.ok) { setError((await res.json().catch(() => null))?.error ?? 'הפעולה נכשלה'); return false }
    setError(''); await load(); return true
  }

  function openEdit(r: ConfRegistration) { setEditing(r); setDraft({ phone: r.phone, answers: { ...r.answers } }) }
  async function save() {
    if (editing && await send(`${API}/registrations/${editing.id}`, 'PATCH', draft)) setEditing(null)
  }
  async function remove(r: ConfRegistration) {
    if (!window.confirm(`למחוק את הנרשם ${r.phone || ''}?`)) return
    await send(`${API}/registrations/${r.id}`, 'DELETE')
  }
  async function addQuestion() {
    if (await send(`${API}/questions`, 'POST', nq)) setNq({ text: '', kind: 'digits', max_digits: 10 })
  }
  async function move(i: number, dir: -1 | 1) {
    const a = questions[i], b = questions[i + dir]
    if (!a || !b) return
    const pa = a.position === b.position ? a.position + dir : a.position
    await send(`${API}/questions/${a.id}`, 'PATCH', { position: b.position })
    await send(`${API}/questions/${b.id}`, 'PATCH', { position: pa })
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-line bg-paper p-3 flex flex-wrap items-end gap-2">
        <input type="search" className={`${inputCls} flex-1 min-w-[220px]`} placeholder="חיפוש: טלפון או תשובה" value={q} onChange={e => setQ(e.target.value)} aria-label="חיפוש חופשי" />
        <span className="text-sm text-ink-soft tabular-nums">{shown.length} מתוך {rows.length} נרשמים</span>
        {canEdit && <>
          <button type="button" onClick={() => setShowQs(v => !v)} className={`${btnCls} border border-line bg-white text-navy`}>{showQs ? 'הסתר שאלות' : 'ניהול שאלות'}</button>
          <a href={`${API}/export`} className={`${btnCls} bg-gold text-navy-dark hover:brightness-105`}><Download className="w-4 h-4" />ייצוא לאקסל</a>
        </>}
      </div>

      {error && <div role="alert" className="rounded-lg bg-red-50 text-red-700 px-4 py-2 text-sm">{error}</div>}

      {canEdit && showQs && (
        <div className="rounded-xl border border-line bg-paper p-4 space-y-3">
          <h3 className="font-bold text-navy">שאלות הרישום (לפי סדר השמעה)</h3>
          <ul className="space-y-2">
            {questions.map((x, i) => (
              <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white p-2 text-sm">
                <span className="tabular-nums text-ink-soft w-6">{i + 1}</span>
                <span className="flex-1 min-w-[200px]">{x.text}</span>
                <span className="text-xs text-ink-soft">{x.kind === 'record' ? 'הקלטה' : `הקשה (עד ${x.max_digits})`}</span>
                <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={x.active} onChange={e => send(`${API}/questions/${x.id}`, 'PATCH', { active: e.target.checked })} />פעילה</label>
                <button type="button" aria-label="הזז למעלה" disabled={i === 0} onClick={() => move(i, -1)} className="px-2 disabled:opacity-30">▲</button>
                <button type="button" aria-label="הזז למטה" disabled={i === questions.length - 1} onClick={() => move(i, 1)} className="px-2 disabled:opacity-30">▼</button>
                <button type="button" aria-label="מחק שאלה" onClick={() => window.confirm('למחוק את השאלה? עדיף לבטל אותה (פעילה).') && send(`${API}/questions/${x.id}`, 'DELETE')} className="text-red-700"><Trash2 className="w-4 h-4" /></button>
              </li>
            ))}
            {loaded && questions.length === 0 && <li className="text-sm text-ink-soft">עוד לא הוגדרו שאלות. עד שיוגדרו, המתקשר ישמע שהרישום סגור.</li>}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <input className={`${inputCls} flex-1 min-w-[220px]`} placeholder="נוסח השאלה כפי שיוקרא למתקשר" maxLength={400} value={nq.text} onChange={e => setNq({ ...nq, text: e.target.value })} aria-label="נוסח השאלה" />
            <select className={inputCls} value={nq.kind} onChange={e => setNq({ ...nq, kind: e.target.value as 'record' | 'digits' })} aria-label="סוג תשובה">
              <option value="digits">הקשה</option><option value="record">הקלטה</option>
            </select>
            {nq.kind === 'digits' && <input type="number" min={1} max={30} className={`${inputCls} w-24`} value={nq.max_digits} onChange={e => setNq({ ...nq, max_digits: Number(e.target.value) || 1 })} aria-label="מקסימום ספרות" />}
            <button type="button" disabled={!nq.text.trim()} onClick={addQuestion} className={`${btnCls} bg-navy text-white disabled:opacity-40`}>הוסף שאלה</button>
          </div>
        </div>
      )}

      <div className="md:hidden space-y-3">
        {shown.map(r => (
          <div key={r.id} className="rounded-xl border border-line bg-paper p-3 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="tabular-nums" dir="ltr">{r.phone || '—'}</span>
              <span className="text-xs text-ink-soft">{r.completed ? 'הושלם' : 'נותק באמצע'}</span>
            </div>
            <div className="text-xs text-ink-soft tabular-nums">{fmtAt(r.created_at)}</div>
            {active.map(x => (
              <div key={x.id} className="border-t border-line pt-2">
                <div className="text-xs text-ink-soft break-words">{x.text}</div>
                <Answer q={x} value={r.answers[x.id]} />
              </div>
            ))}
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
              <th scope="col" className="px-3 py-3 font-medium whitespace-nowrap">תאריך ושעה</th>
              <th scope="col" className="px-3 py-3 font-medium">טלפון</th>
              {active.map(x => <th key={x.id} scope="col" className="px-3 py-3 font-medium">{x.text}</th>)}
              <th scope="col" className="px-3 py-3 font-medium">סטטוס</th>
              {canEdit && <th scope="col" className="px-3 py-3 font-medium"><span className="sr-only">פעולות</span></th>}
            </tr>
          </thead>
          <tbody>
            {shown.map(r => (
              <tr key={r.id} className="border-t border-line align-top">
                <td className="px-3 py-3 whitespace-nowrap tabular-nums">{fmtAt(r.created_at)}</td>
                <td className="px-3 py-3 tabular-nums" dir="ltr" style={{ textAlign: 'right' }}>{r.phone || '—'}</td>
                {active.map(x => <td key={x.id} className="px-3 py-3"><Answer q={x} value={r.answers[x.id]} /></td>)}
                <td className="px-3 py-3 whitespace-nowrap">{r.completed ? 'הושלם' : 'נותק באמצע'}</td>
                {canEdit && <td className="px-3 py-3 whitespace-nowrap">
                  <button type="button" onClick={() => openEdit(r)} className="text-navy underline text-[13px] me-3">עריכה</button>
                  <button type="button" onClick={() => remove(r)} className="text-red-700 underline text-[13px]">מחיקה</button>
                </td>}
              </tr>
            ))}
            {loaded && shown.length === 0 && <tr><td colSpan={active.length + 4} className="px-4 py-10 text-center text-ink-soft">{rows.length ? 'אין נרשמים שמתאימים לחיפוש.' : 'עוד אין נרשמים לכנס.'}</td></tr>}
          </tbody>
        </table>
      </div>

      {editing && (
        <Modal open onClose={() => setEditing(null)} title="עריכת נרשם">
          <div className="space-y-3">
            <label className="block text-sm">טלפון
              <input className={`${inputCls} w-full mt-1`} dir="ltr" value={draft.phone} maxLength={30} onChange={e => setDraft({ ...draft, phone: e.target.value })} /></label>
            {active.map(x => (
              <label key={x.id} className="block text-sm">{x.text}
                <input className={`${inputCls} w-full mt-1`} maxLength={500} value={draft.answers[x.id] ?? ''} onChange={e => setDraft({ ...draft, answers: { ...draft.answers, [x.id]: e.target.value } })} /></label>
            ))}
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
