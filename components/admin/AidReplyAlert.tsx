'use client'
import { useState, useEffect, useCallback, useRef } from 'react'
import Link from 'next/link'
import { CornerDownLeft, MessagesSquare, IdCard, X, Minus } from 'lucide-react'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 16.12.2026 (שלמה): חלונית צפה בצד — מבקש סיוע שחזר מבירור (שלחנו לו הודעה והוא השיב).
// 🔴 27.12.2026 (שמרלר): וגם מבקש שאושר והשיב אחרי מייל האישור ("הכסף התקבל").
// לכל תשובה: קישור ישיר להתכתבות (נפתחת לשונית המבקש) ולכרטסת הצאצא.
//
// נעלמת מעצמה כשפותחים את ההתכתבות (ההודעה מסומנת כנקראה בשרת, לכל הצוות).
// "הסתרה" (✕) — רק אצלך, ועד שמגיעה תשובה חדשה יותר מאותו מבקש.
// מזעור — לכפתור קטן; תשובה חדשה פותחת את החלונית שוב.
// ─────────────────────────────────────────────────────────────────────────────

export interface AidReplyItem {
  request_id: string; msg_id: string; body: string; at: string; count: number
  /** השיב אחרי מייל האישור (ולא בבירור) */
  approved?: boolean
  name: string; request_no: number | null; reason: string; beneficiary_id: string | null
}

/** אירוע שמרענן את החלונית מיד (נשלח כשנפתחת התכתבות ונקראת). */
export const AID_REPLIES_CHANGED = 'aid-replies-changed'
const HIDDEN_KEY = 'aid-reply-hidden'
const MIN_KEY = 'aid-reply-min'
const POLL_MS = 60_000

const readHidden = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] }
}

function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000))
  if (min < 1) return 'עכשיו'
  if (min < 60) return `לפני ${min} דק׳`
  const h = Math.round(min / 60)
  if (h < 24) return h === 1 ? 'לפני שעה' : `לפני ${h} שעות`
  return new Date(iso).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Jerusalem' })
}

export default function AidReplyAlert({ enabled }: { enabled: boolean }) {
  const [items, setItems] = useState<AidReplyItem[]>([])
  const [hidden, setHidden] = useState<string[]>([])
  const [min, setMin] = useState(false)
  const [fresh, setFresh] = useState<Set<string>>(new Set())
  const known = useRef<Set<string> | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/financial-aid/new-replies', { cache: 'no-store' })
      if (!r.ok) return
      const list = ((await r.json().catch(() => ({}))).replies ?? []) as AidReplyItem[]
      const hide = new Set(readHidden())
      // תשובה שלא הייתה בטעינה הקודמת = חדשה: מהבהבת ופותחת את החלונית הממוזערת
      const arrived = known.current ? list.filter(x => !known.current!.has(x.msg_id) && !hide.has(x.msg_id)) : []
      known.current = new Set(list.map(x => x.msg_id))
      setItems(list)
      if (arrived.length) {
        setFresh(new Set(arrived.map(x => x.msg_id)))
        setMin(false)
        try { sessionStorage.removeItem(MIN_KEY) } catch { /* ignore */ }
      }
    } catch { /* רשת — ננסה בסבב הבא */ }
  }, [])

  useEffect(() => {
    if (!enabled) return
    // ⚠️ אחסון הדפדפן נקרא רק אחרי ההרכבה, כדי לא לשבור hydration; הטעינה מה-API אסינכרונית.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHidden(readHidden())
    try { setMin(sessionStorage.getItem(MIN_KEY) === '1') } catch { /* ignore */ }
    void load()
    const tick = setInterval(() => { if (document.visibilityState === 'visible') void load() }, POLL_MS)
    const on = () => void load()
    const vis = () => { if (document.visibilityState === 'visible') void load() }
    window.addEventListener(AID_REPLIES_CHANGED, on)
    document.addEventListener('visibilitychange', vis)
    return () => {
      clearInterval(tick)
      window.removeEventListener(AID_REPLIES_CHANGED, on)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [enabled, load])

  const shown = items.filter(x => !hidden.includes(x.msg_id))
  if (!enabled || !shown.length) return null

  const hide = (id: string) => {
    // שומרים רק מזהים שעדיין רלוונטיים, כדי שהרשימה לא תתנפח
    const next = [...hidden.filter(h => items.some(x => x.msg_id === h)), id]
    setHidden(next)
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  }
  const setMinimized = (v: boolean) => {
    setMin(v)
    if (v) setFresh(new Set())
    try { if (v) sessionStorage.setItem(MIN_KEY, '1'); else sessionStorage.removeItem(MIN_KEY) } catch { /* ignore */ }
  }
  const approvedCount = shown.filter(x => x.approved).length
  const title = shown.length === 1
    ? (approvedCount ? 'תשובה חדשה אחרי אישור' : 'חזר מבירור — תשובה חדשה')
    : approvedCount === 0 ? `${shown.length} חזרו מבירור — תשובות חדשות`
      : approvedCount === shown.length ? `${shown.length} תשובות חדשות אחרי אישור`
        : `${shown.length} תשובות חדשות ממבקשים`

  if (min) {
    return (
      <button type="button" onClick={() => setMinimized(false)} dir="rtl"
        className="aid-reply-pill fixed left-4 top-[76px] z-40 inline-flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-3.5 py-2 text-[12px] font-bold text-amber-900 shadow-lg transition hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 animate-returned-pulse">
        <CornerDownLeft size={14} aria-hidden /> {title}
      </button>
    )
  }

  return (
    <aside dir="rtl" aria-label={title} aria-live="polite"
      className="fixed left-4 top-[76px] z-40 flex w-[min(360px,calc(100vw-2rem))] max-h-[calc(100vh-110px)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
      <header className="flex items-center gap-2.5 border-b border-slate-100 bg-[#FBF8F1] px-4 py-3">
        <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 text-amber-800 animate-returned-pulse">
          <CornerDownLeft size={15} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-slate-800">{title}</p>
          <p className="text-[11px] text-slate-500">סיוע · נעלמת כשפותחים את ההתכתבות</p>
        </div>
        <button type="button" onClick={() => setMinimized(true)} aria-label="מזעור"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
          <Minus size={16} />
        </button>
      </header>

      <ul className="flex flex-col gap-2 overflow-y-auto bg-slate-50/60 p-3">
        {shown.map(x => (
          <li key={x.msg_id}
            className={`rounded-xl border bg-white px-3.5 py-3 ${fresh.has(x.msg_id) ? 'border-amber-300 animate-returned-pulse' : 'border-slate-200'}`}>
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-bold text-slate-800">{x.name}</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {x.request_no ? <><span className="tabular-nums">{x.request_no}</span> · </> : null}
                  {x.approved && <><span className="font-semibold text-emerald-700">אושר</span> · </>}{x.reason} · {ago(x.at)}
                  {x.count > 1 && <> · <span className="font-semibold text-amber-800">{x.count} הודעות</span></>}
                </p>
              </div>
              <button type="button" onClick={() => hide(x.msg_id)} aria-label={`הסתרת התשובה של ${x.name}`} title="הסתרה (תחזור אם יכתוב שוב)"
                className="-m-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-slate-300 transition hover:bg-slate-100 hover:text-slate-600">
                <X size={14} />
              </button>
            </div>
            <p className="mt-2 line-clamp-3 rounded-lg border border-amber-100 bg-amber-50/60 px-2.5 py-1.5 text-[12.5px] leading-relaxed text-slate-800">
              {x.body || '(צורפו קבצים)'}
            </p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Link href={`/admin/financial-aid/${x.request_id}?thread=applicant`}
                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg bg-navy px-3 text-[11.5px] font-bold text-white transition hover:bg-navy-dark">
                <MessagesSquare size={12} aria-hidden /> להתכתבות
              </Link>
              {x.beneficiary_id && (
                <Link href={`/admin/beneficiaries/${x.beneficiary_id}`}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-[11.5px] font-bold text-slate-700 transition hover:border-slate-300 hover:bg-slate-50">
                  <IdCard size={12} aria-hidden /> לכרטסת
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </aside>
  )
}
