'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Send } from 'lucide-react'
import { requestErrorMessage } from '@/lib/lineageFaultNotice'
import { FIX_DEFAULT_SENDER, FIX_SENDERS } from '@/lib/lineageFixSenders'
import { FIX_BULK_BATCH, type BulkPerson } from '@/lib/lineageFixBulk'
import { FixConfirmBar } from './LineageFixEmailSend'
import { MailFrame } from './LineageFixMailSent'
import s from './LineageFixMail.module.css'

// "שלח לכולם" בבדיקה המעמיקה: כל משפחה מקבלת את נוסח המענה האישי שלה (כמו "בדוק מצב תיקון").
// הפתיחה היא תצוגה מקדימה בלבד. השליחה יוצאת רק אחרי אישור עם מספר הנמענים, ובקבוצות של
// FIX_BULK_BATCH. השרת שולח רק למי שברשימה אצלו ברגע השליחה. ראו app/api/admin/lineage-fix-status/bulk.

const API = '/api/admin/lineage-fix-status/bulk'

type Preview = { sender: string; toSend: BulkPerson[]; skipped: Record<'noEmail' | 'chainOk' | 'otherReason' | 'sentToday', BulkPerson[]> }
type Result = { id: string; name: string; email: string | null; status: 'sent' | 'failed' | 'skipped'; error?: string }
type Phase = 'loading' | 'ready' | 'sending' | 'done'

const SKIP_LABELS: [keyof Preview['skipped'], string, string?][] = [
  ['noEmail', 'אין כתובת מייל בתיק'],
  ['chainOk', 'סדר הדורות כבר תקין עכשיו', 'כדאי "בדיקה מחדש"'],
  ['otherReason', 'בבדיקה מעמיקה מסיבה שהמזכירות הקלידה'],
  ['sentToday', 'כבר קיבלו מייל היום'],
]

async function post<T>(body: object): Promise<T> {
  const r = await fetch(API, {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => { throw new Error(requestErrorMessage(0, null)) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(requestErrorMessage(r.status, d))
  return d as T
}

const names = (list: BulkPerson[]) => list.slice(0, 3).map(p => p.name).join(' · ') + (list.length > 3 ? ` · ועוד ${list.length - 3}` : '')

function BulkModal({ onClose, onSent }: { onClose: () => void; onSent: (ids: string[]) => void }) {
  const [on, setOn] = useState(false)
  const [phase, setPhase] = useState<Phase>('loading')
  const [sender, setSender] = useState(FIX_DEFAULT_SENDER)
  const [prev, setPrev] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [page, setPage] = useState(0)
  const [mail, setMail] = useState<{ name: string; to: string | null; html: string } | null>(null)
  const [results, setResults] = useState<Result[]>([])
  const [skipped, setSkipped] = useState(0)
  const [asking, setAsking] = useState(false)
  const mailSeq = useRef(0)

  useEffect(() => { const raf = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(raf) }, [])

  useEffect(() => {
    post<Preview>({ action: 'preview', sender: FIX_DEFAULT_SENDER })
      .then(d => { setPrev(d); setPhase('ready') })
      .catch(e => { setError((e as Error).message); setPhase('ready') })
  }, [])

  const total = prev?.toSend.length ?? 0
  const current = prev?.toSend[total ? ((page % total) + total) % total : 0]

  // המייל האישי של המשפחה שמוצגת (קריאה בלבד)
  useEffect(() => {
    if (!current || phase !== 'ready') return
    const seq = ++mailSeq.current
    post<{ html: string; name: string; to: string | null }>({ action: 'mail', id: current.id, sender })
      .then(d => { if (seq === mailSeq.current) setMail({ name: d.name, to: d.to, html: d.html }) })
      .catch(e => { if (seq === mailSeq.current) { setMail(null); setError((e as Error).message) } })
  }, [current, sender, phase])

  const busy = phase === 'sending'
  const close = useCallback(() => { if (!busy) onClose() }, [busy, onClose])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [close])

  const send = async () => {
    if (!prev || !total) return
    setAsking(false)
    setPhase('sending'); setError(''); setResults([])
    const ids = prev.toSend.map(p => p.id)
    for (let i = 0; i < ids.length; i += FIX_BULK_BATCH) {
      try {
        const d = await post<{ results: Result[] }>({ action: 'send', ids: ids.slice(i, i + FIX_BULK_BATCH), sender })
        setResults(r => [...r, ...d.results])
        onSent(d.results.filter(x => x.status === 'sent').map(x => x.id))
      } catch (e) {
        // הקבוצה לא ידועה (ייתכן שחלק נשלח): עוצרים, והיומן והסימון בטבלה מראים מה יצא
        setError(`${(e as Error).message} השליחה נעצרה. בדוק ביומן הפעולות מי כבר קיבל.`)
        break
      }
    }
    setSkipped(Object.values(prev.skipped).reduce((n, l) => n + l.length, 0))
    setPhase('done')
  }

  const ok = results.filter(r => r.status === 'sent').length
  const failed = results.filter(r => r.status !== 'sent')
  const last = results[results.length - 1]

  return createPortal(
    <div className={`${s.scrim} ${on ? s.scrimOn : ''}`} onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div className={`${s.modal} ${s.modalBulk}`} role="dialog" aria-modal="true" aria-labelledby="fix-bulk-title">
        <div className={s.bh}>
          <div>
            <h3 id="fix-bulk-title">שליחת נוסח המענה לכל המשפחות בבדיקה מעמיקה</h3>
            <p>כל משפחה מקבלת את הסיבה שלה: באיזה דור, מה נרשם ומה מופיע ברשימה המאושרת, עם קישור תיקון חדש ל-30 יום. שום דבר לא יוצא עד שתלחץ &quot;שלח&quot;.</p>
          </div>
          <button type="button" className={s.x} aria-label="סגירה" onClick={close} style={{ visibility: busy ? 'hidden' : undefined }}>×</button>
        </div>
        <div className={s.grid}>
          <div className={s.left}>
            {phase === 'loading' && <p className={s.plain}>טוען את רשימת הנמענים…</p>}
            {phase === 'ready' && prev && (
              <>
                <div className={s.big}><b>{total}</b><span>משפחות יקבלו מייל</span></div>
                <div className={s.skips}>
                  <h4>לא יקבלו, ולמה</h4>
                  {SKIP_LABELS.map(([k, label, hint]) => prev.skipped[k].length > 0 && (
                    <details key={k} className={s.skip}>
                      <summary><span>{label}{hint && <> <em>· {hint}</em></>}</span><b>{prev.skipped[k].length}</b></summary>
                      <ul><li>{names(prev.skipped[k])}</li></ul>
                    </details>
                  ))}
                </div>
                <div className={s.field}>
                  <h4>שליחה מהכתובת</h4>
                  <select aria-label="שליחה מהכתובת" value={sender} onChange={e => { setSender(e.target.value); setMail(null) }}>
                    {FIX_SENDERS.map(x => <option key={x.email} value={x.email}>{x.email} ({x.label})</option>)}
                  </select>
                </div>
              </>
            )}
            {(phase === 'sending' || phase === 'done') && (
              <>
                {phase === 'sending' ? (
                  <div>
                    <div className={s.big}><b>{results.length}</b><span>מתוך {total} טופלו</span></div>
                    <div className={s.prog}><i style={{ width: `${total ? (results.length / total) * 100 : 0}%` }} /></div>
                  </div>
                ) : (
                  <div>
                    <h4 className={s.doneTitle}>השליחה הסתיימה</h4>
                    <div className={s.sum}>
                      <div className={s.ok}><b>{ok}</b><span>נשלחו</span></div>
                      <div className={s.bad}><b>{failed.length}</b><span>נכשלו</span></div>
                      <div><b>{skipped}</b><span>דולגו</span></div>
                    </div>
                  </div>
                )}
                <ul className={s.feed}>
                  {[...results].reverse().slice(0, 9).map(r => (
                    <li key={r.id} className={r.status === 'sent' ? '' : s.f}>
                      <i />משפחת {r.name || '—'}{r.error ? ` · ${r.error}` : ''}<span className={s.ltr}>{r.email}</span>
                    </li>
                  ))}
                </ul>
                {phase === 'done' && failed.length > 0 && <p className={s.plain}>מי שנכשל לא קיבל קישור חדש מהשליחה הזו. אפשר ללחוץ שוב על &quot;שלח לכולם&quot;: מי שכבר קיבל היום ידולג.</p>}
                {phase === 'done' && <p className={s.plain}>כל השליחות נרשמו ביומן הפעולות, ובטבלה מופיע &quot;נשלח · עכשיו&quot; ליד כל משפחה.</p>}
              </>
            )}
          </div>
          <div className={s.right}>
            <div className={s.pager}>
              <button type="button" aria-label="הקודם" disabled={busy || total < 2} onClick={() => setPage(p => p - 1)}>›</button>
              <span className={s.who2}>
                {phase === 'sending' && last ? <>משפחת <b>{last.name}</b></> : current ? <>משפחת <b>{current.name}</b> <small className={s.ltr}>{current.email}</small></> : '—'}
              </span>
              <button type="button" aria-label="הבא" disabled={busy || total < 2} onClick={() => setPage(p => p + 1)}>‹</button>
            </div>
            <div className={s.pv}>
              {mail && current ? (
                <div className={`${s.viewport} ${s.vpBulk}`}><div className={s.reel}><MailFrame html={mail.html} title={`המייל של משפחת ${mail.name}`} /></div></div>
              ) : <p className={s.plain} style={{ padding: 24 }}>{phase === 'ready' && !total && !error ? 'אין משפחות לשליחה כרגע.' : ''}</p>}
            </div>
          </div>
        </div>
        {asking && (
          <div style={{ padding: '0 20px 12px' }}>
            <FixConfirmBar question={`לשלוח עכשיו מייל תיקון אישי ל-${total} משפחות מהכתובת ${sender}? לכל משפחה ייווצר קישור תיקון חדש, ואי אפשר לבטל אחרי השליחה.`}
              yes={`אישור ושליחה ל-${total}`} onYes={send} onNo={() => setAsking(false)} />
          </div>
        )}
        <div className={s.bf}>
          <p className={`${s.note} ${error ? s.noteErr : ''}`} role="status">
            {error || (busy ? 'שולח. אפשר להישאר בחלון עד הסיום.' : phase === 'ready' ? 'המייל של כל משפחה שונה. דפדף בחצים כדי לראות כמה דוגמאות לפני השליחה.' : '')}
          </p>
          {phase !== 'done' && <button type="button" className={`${s.btn} ${s.btnGhost}`} onClick={close} style={{ visibility: busy ? 'hidden' : undefined }}>ביטול</button>}
          {phase === 'done'
            ? <button type="button" className={`${s.btn} ${s.btnPrimary}`} onClick={onClose}>חזרה לטבלה</button>
            : <button type="button" className={`${s.btn} ${s.btnPrimary}`} disabled={busy || phase === 'loading' || !total || asking} onClick={() => setAsking(true)}>
                {busy ? 'שולח…' : `שלח ל-${total} משפחות`}
              </button>}
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default function LineageFixBulkSend({ onSent }: { onSent?: (ids: string[]) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy-dark">
        <Send size={15} /> שלח לכולם
      </button>
      {open && <BulkModal onClose={() => setOpen(false)} onSent={ids => onSent?.(ids)} />}
    </>
  )
}
