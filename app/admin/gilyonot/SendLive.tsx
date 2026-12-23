'use client'

// שליחה חיה של גיליון: מחוון התקדמות, ספירה לאחור, קצב מול התקרה, קצב לפי דקה, משפך מתוך מה שנשלח,
// פעילות לפי שעה, חיפוש נמען (חלון קופץ), עשרת האחרונים ויומן.
// נתונים: /api/admin/gilyonot/issues/[id]/live. בזמן שליחה מתעדכן כל 5 שניות, והשעון יורד כל שנייה.

import { useEffect, useState } from 'react'
import { Search, OctagonX, Play } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import { pctOfSent, type EngagedPerson, type EngageHour, type LiveGap, type LiveMinute } from '@/lib/gilyonotLive'
import { RecipientSearch } from './RecipientSearch'
import s from './SendLive.module.css'
import { parashaLabel } from '@/lib/gilyonotFileName'

interface LiveData {
  issue: { id: string; title: string; parasha: string; status: string; started_at: string | null; completed_at: string | null }
  total: number; sent: number; pending: number; failed: number
  delivered: number; opened: number; clicked: number; downloaded: number
  recent: { email: string; sent_at: string }[]
  rate: number; etaSec: number | null; active: boolean
  firstSent: string | null; lastSent: string | null
  minutes: LiveMinute[]; gaps: LiveGap[]
  ceiling: number; byHour: EngageHour[]; people: EngagedPerson[]
}

const POLL_MS = 5000
const ARC = 653
const f = (n: number) => n.toLocaleString('en')
const hm = (iso: string | null | undefined) => iso ? new Date(iso).toTimeString().slice(0, 5) : '—'
const hms = (iso: string) => new Date(iso).toTimeString().slice(0, 8)
const clock = (sec: number) => {
  const r = Math.max(0, Math.round(sec))
  return `${Math.floor(r / 3600)}:${String(Math.floor((r % 3600) / 60)).padStart(2, '0')}:${String(r % 60).padStart(2, '0')}`
}
const w = (n: number, of: number) => `${of ? Math.min(100, (n / of) * 100) : 0}%`
const SERIES = [['opened', 'פתחו', '#16213a'], ['clicked', 'הקליקו', '#c8902d'], ['downloaded', 'הורידו', '#7a8aa8']] as const

export function SendLive({ issueId }: { issueId: string }) {
  const [d, setD] = useState<LiveData | null>(null)
  const [at, setAt] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [err, setErr] = useState('')
  const [search, setSearch] = useState(false)
  const sending = d?.issue.status === 'sending'
  const paused = d?.issue.status === 'paused'
  const [busy, setBusy] = useState(false)
  const [ctlErr, setCtlErr] = useState('')
  const [tick, setTick] = useState(0)

  // עצור / המשך: הסטטוס מתעדכן מיד במסך, וה-worker עוצר תוך כ-3 שניות
  const control = async (stop: boolean) => {
    setBusy(true); setCtlErr('')
    try {
      const res = await fetch(`/api/admin/gilyonot/issues/${issueId}/pause`, { method: stop ? 'POST' : 'DELETE' })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) setCtlErr(j.error || 'הפעולה נכשלה')
      else setD(prev => prev ? { ...prev, active: stop ? false : prev.active, issue: { ...prev.issue, status: j.status } } : prev)
    } catch { setCtlErr('הפעולה נכשלה, נסה שוב') }
    setBusy(false)
    setTick(t => t + 1)
  }

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      try {
        const res = await fetch(`/api/admin/gilyonot/issues/${issueId}/live`, { cache: 'no-store' })
        const j = await res.json().catch(() => ({}))
        if (!live) return
        if (!res.ok) setErr(j.error || 'הטעינה נכשלה')
        else { setD(j); setAt(Date.now()); setErr('') }
        if (res.ok && j.issue?.status !== 'sending' && j.issue?.status !== 'paused') return
      } catch { if (live) setErr('הטעינה נכשלה') }
      if (live) timer = setTimeout(load, POLL_MS)
    }
    load()
    return () => { live = false; clearTimeout(timer) }
  }, [issueId, tick])

  useEffect(() => {
    if (!sending) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [sending])

  if (!d) return <div className={s.wrap}><p className={s.sub}>{err || 'טוען את מצב השליחה...'}</p></div>

  const p = d.total ? d.sent / d.total : 0
  const left = d.etaSec !== null ? Math.max(0, d.etaSec - Math.max(0, now - at) / 1000) : null
  const endIso = left !== null ? new Date(now + left * 1000).toISOString() : d.issue.completed_at
  const stopped = (sending && !d.active && d.pending > 0) || paused
  const max = Math.max(1, ...d.minutes.map(m => m.count))
  const lastGap = d.gaps.at(-1)
  const ceiling = d.ceiling || 1
  const hourMax = Math.max(1, ...d.byHour.map(h => h.opened + h.clicked + h.downloaded))
  const hourTotal = d.byHour.reduce((n, h) => n + h.opened, 0)
  const noDelivery = d.sent > 50 && d.delivered === 0

  const events: [string, string][] = []
  if (d.issue.started_at || d.firstSent) events.push([hm(d.issue.started_at ?? d.firstSent), `השליחה התחילה · ${f(d.total)} נמענים`])
  for (const g of d.gaps) {
    events.push([hm(g.from), `השליחה נעצרה${g.to ? ` ל-${g.minutes} דקות` : ''} (פריסה של האתר או נעילה)`])
    if (g.to && g.resumedAt) events.push([hm(g.to), `השליחה המשיכה מנמען ${f(g.resumedAt)}`])
  }
  events.push(d.issue.status === 'sent'
    ? [hm(d.issue.completed_at), `השליחה הסתיימה · ${f(d.sent)} נשלחו${d.failed ? `, ${f(d.failed)} נכשלו` : ''}`]
    : ['—', stopped ? `השליחה עצורה כבר ${lastGap?.minutes ?? 0} דקות · ${f(d.pending)} ממתינים` : 'השליחה פעילה · לא למזג ולא לפרוס עד הסיום'])

  const funnel: [string, number, string | null][] = [
    ['נמסרו', d.delivered, noDelivery ? 'Resend לא מעביר לנו אירועי מסירה. צריך לסמן email.delivered ב-Webhook של Resend.' : null],
    ['פתחו', d.opened, 'לפי תמונת מעקב. מי שחוסם תמונות נספר רק כשהוא מקליק או מוריד.'],
    ['הקליקו', d.clicked, 'כל קישור בגוף המייל, חוץ מקישור ההסרה.'],
    ['הורידו מהקישור', d.downloaded, 'הקובץ מצורף למייל, ולכן רוב הקוראים פותחים אותו מהצרופה. כאן נספר רק מי שהוריד מהקישור באתר.'],
  ]

  return (
    <div className={s.wrap}>
      <div className={s.top}><div><h1 className={s.title}>גיליונות החתם סופר</h1><div className={s.sub}>שליחה חיה · {d.issue.title} · {parashaLabel(d.issue.parasha)}</div></div></div>

      <div className={s.hero}>
        <div className={s.ring}>
          <svg width="240" height="240" aria-hidden>
            <circle cx="120" cy="120" r="104" stroke="#ffffff18" strokeWidth="18" fill="none" />
            <circle cx="120" cy="120" r="104" stroke="#c8902d" strokeWidth="18" fill="none" strokeLinecap="round" strokeDasharray={ARC} strokeDashoffset={ARC * (1 - p)} />
          </svg>
          <div className={s.c}><b className={s.num}>{Math.round(p * 100)}%</b><small className={s.num}>{f(d.sent)} / {f(d.total)}</small></div>
        </div>
        <div style={{ position: 'relative', zIndex: 1 }}>
          {d.active
            ? <span className={s.live}><span className={s.dot} />שולח עכשיו</span>
            : <span className={s.live} style={stopped || paused ? { background: '#ef444422', color: '#f87171' } : undefined}>{paused ? 'השליחה נעצרה ידנית' : stopped ? 'השליחה עצורה' : d.issue.status === 'sent' ? 'השליחה הסתיימה' : 'ממתין לשליחה'}</span>}
          {(sending || paused) && (
            <div className={s.ctl}>
              {sending
                ? <button type="button" className={s.stop} disabled={busy} onClick={() => void control(true)}><OctagonX size={18} aria-hidden />{busy ? 'עוצר...' : 'עצור שליחה'}</button>
                : <button type="button" className={s.resume} disabled={busy} onClick={() => void control(false)}><Play size={18} aria-hidden />{busy ? 'ממשיך...' : 'המשך שליחה'}</button>}
              {paused && !ctlErr && <span style={{ fontSize: 13, color: '#b9c1d4' }}>{f(d.pending)} ממתינים. ההמשך יוצא מהנמען הבא, בלי כפילות.</span>}
              {ctlErr && <span className={s.ctlErr} role="alert">{ctlErr}</span>}
            </div>
          )}
          <h2 className={s.h2}>{d.issue.status === 'sent' ? 'השליחה הסתיימה' : paused ? 'השליחה עצורה' : left !== null ? <>נותרו <span className={s.num}>{clock(left)}</span> שעות</> : 'אין קצב לחשב זמן סיום'}</h2>
          <div style={{ color: '#b9c1d4', fontSize: 14 }}>
            {d.issue.status === 'sent' ? 'הסתיימה ב-' : 'צפי סיום: '}<b style={{ color: '#fff' }} className={s.num}>{hm(endIso)}</b>
          </div>
          <div className={s.kp}>
            <div><span>נשלחו</span><b className={s.num}>{f(d.sent)}</b></div>
            <div><span>ממתינים</span><b className={s.num}>{f(d.pending)}</b></div>
            <div><span>נכשלו</span><b className={s.num}>{f(d.failed)}</b></div>
            <div><span>פתחו</span><b className={s.num}>{f(d.opened)}</b><em className={s.num}>{pctOfSent(d.opened, d.sent)}%</em></div>
          </div>
          <div className={s.bar}><i style={{ background: '#c8902d', width: w(d.sent, d.total) }} /><i style={{ background: '#ef4444', width: w(d.failed, d.total) }} /></div>
          <div className={s.tl}><span>התחלה {hm(d.issue.started_at ?? d.firstSent)}</span><span>עכשיו</span><span>סיום משוער</span></div>
          <div className={s.speed}>
            <div className={s.speedHead}><span>קצב שליחה</span><b className={s.num}>{d.rate} <small>מתוך {ceiling} בשנייה</small></b></div>
            <div className={s.gauge} role="meter" aria-valuemin={0} aria-valuemax={ceiling} aria-valuenow={d.rate} aria-label="קצב שליחה מול התקרה">
              <i style={{ width: w(d.rate, ceiling) }} />
            </div>
            <small>התקרה היא המכסה של חשבון Resend. מעל המכסה Resend דוחה מיילים, ולכן השליחה לא עוברת אותה.</small>
          </div>
          <div className={s.shield}>{lastGap
            ? lastGap.to
              ? `עצירה אחרונה ב-${hm(lastGap.from)} למשך ${lastGap.minutes} דקות, השליחה המשיכה מנמען ${f(lastGap.resumedAt ?? 0)} בלי כפילות.`
              : `השליחה עצורה מאז ${hm(lastGap.from)}. היא תמשיך מהנמען הבא כשהנעילה תשתחרר.`
            : 'אין עצירות בשליחה הזו עד עכשיו.'}</div>
        </div>
      </div>

      <div className={s.grid}>
        <div className={s.card}><h3>קצב שליחה לפי דקה</h3><p>כל עמודה היא דקה; הקו הצהוב מסמן עצירה בשליחה (בדרך כלל פריסה של האתר)</p>
          <svg viewBox="0 0 600 180" width="100%" height="180" role="img" aria-label="מיילים שנשלחו בכל דקה ב-40 הדקות האחרונות">
            {d.minutes.map((m, i) => {
              // גובה מרבי 130 כמו במוקאפ, כדי שהתווית למעלה לא תעלה על העמודות. דקת עצירה: עמודה אדומה נמוכה
              const v = m.count ? Math.max(3, (m.count / max) * 130) : m.gap ? 8 : 0
              return <rect key={m.t} x={590 - i * 15} y={170 - v} width="10" height={v} rx="3" fill={m.gap ? '#ef4444' : '#16213a'}><title>{`${hm(m.t)} · ${f(m.count)}`}</title></rect>
            })}
            {d.minutes.map((m, i) => m.gap && !d.minutes[i + 1]?.gap
              ? <g key={`g${m.t}`}><line x1={590 - i * 15} x2={590 - i * 15} y1="0" y2="170" stroke="#c8902d" strokeDasharray="4" /><text x={585 - i * 15} y="12" fontSize="11" fill="#c8902d" textAnchor="end">עצירה</text></g>
              : null)}
          </svg>
        </div>

        <div className={s.card}>
          <h3>משפך הקריאה</h3><p>אחוז מתוך {f(d.sent)} שנשלחו בפועל · מתעדכן בזמן אמת</p>
          <div className={s.funnel}>
            {funnel.map(([l, v, hint]) => (
              <div key={l}>
                <div className={s.l}><span>{l}</span><span className={s.num}><b>{f(v)}</b> · {pctOfSent(v, d.sent)}%</span></div>
                <div className={s.t}><i style={{ width: `${pctOfSent(v, d.sent)}%` }} /></div>
                {hint && <small className={l === 'נמסרו' && noDelivery ? s.warn : s.hint}>{hint}</small>}
              </div>
            ))}
          </div>
          <button type="button" className={s.who} onClick={() => setSearch(true)} disabled={!d.sent}>
            <Search size={16} aria-hidden />חיפוש נמען: מי פתח, מתי, ומי לא
          </button>
        </div>

        <div className={s.card}>
          <h3>פעילות לפי שעה</h3><p>24 השעות האחרונות · {f(hourTotal)} פתחו לראשונה בטווח הזה</p>
          <div className={s.legend}>{SERIES.map(([, l, c]) => <span key={l}><i style={{ background: c }} />{l}</span>)}</div>
          <svg viewBox="0 0 600 170" width="100%" height="170" role="img" aria-label="פתיחות, הקלקות והורדות בכל שעה ב-24 השעות האחרונות">
            {d.byHour.map((h, i) => {
              // RTL: השעה החדשה בצד שמאל, כמו בגרף הדקות
              const x = 576 - (d.byHour.length - 1 - i) * 24
              let y = 150
              return <g key={h.t}>
                {SERIES.map(([k, l, c]) => {
                  const v = (h[k] / hourMax) * 130
                  y -= v
                  return v > 0 ? <rect key={k} x={x} y={y} width="16" height={v} fill={c}><title>{`${hm(h.t)} · ${l} ${f(h[k])}`}</title></rect> : null
                })}
                {i % 4 === 3 && <text x={x + 8} y="166" fontSize="10" fill="#5b6475" textAnchor="middle">{hm(h.t)}</text>}
              </g>
            })}
            <line x1="0" x2="600" y1="150.5" y2="150.5" stroke="#ece3d6" />
          </svg>
        </div>

        <div className={s.card}><h3>נשלחו עכשיו</h3><p>עשרת האחרונים</p>
          <ul className={s.feed}>
            {d.recent.length ? d.recent.map(r => <li key={r.email + r.sent_at}><span dir="ltr">{r.email}</span><em className={s.num}>✓ {hms(r.sent_at)}</em></li>) : <li>עוד לא נשלח אף מייל</li>}
          </ul>
        </div>

        <div className={`${s.card} ${s.wide}`}><h3>יומן אירועים</h3><p>מה קרה בשליחה הזו</p>
          {events.map(([t, x], i) => <div key={i} className={s.ev}><b className={s.num}>{t}</b>{x}</div>)}
        </div>
      </div>
      {err && <p className={s.sub} style={{ marginTop: 12, color: '#b91c1c' }}>{err} · מנסה שוב</p>}

      <Modal open={search} onClose={() => setSearch(false)} title="חיפוש נמען: מה קרה למייל שלו" size="xl">
        <RecipientSearch issueId={issueId} />
      </Modal>
    </div>
  )
}
