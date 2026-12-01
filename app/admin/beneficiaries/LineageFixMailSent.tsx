'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import s from './LineageFixMail.module.css'

// חלונית "המייל נשלח" (ב׳ · תיבת הדואר): מציגה את המייל האמיתי שנשלח, כפי שהוא מגיע למשפחה,
// ונסגרת לבד אחרי 5 שניות. עכבר על החלונית עוצר את הספירה; Esc או לחיצה בחוץ סוגרים מיד.
// הנתונים מגיעים מהשרת (action: 'email') ולא נבנים מחדש בלקוח.

export const FIX_MAIL_SENT_EVENT = 'fix-mail-sent'
export const FIX_MAIL_SECONDS = 5

export type FixMailSent = {
  id: string; sentTo: string; recipientName: string; subject: string; html: string; sender: string; expiresAt: string
}

/** מודיע לשאר המסך (חלונית ההצלחה, הבהוב השורה) שמייל נשלח. */
export const announceFixMailSent = (d: FixMailSent) =>
  window.dispatchEvent(new CustomEvent<FixMailSent>(FIX_MAIL_SENT_EVENT, { detail: d }))

const dateHe = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('he-IL', { timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '.')
}

/** המייל ב-iframe בלי סקריפטים. מודד את הגובה כדי שאפשר יהיה לגלול אותו "בלייב". */
export function MailFrame({ html, onHeight, title }: { html: string; onHeight?: (h: number) => void; title: string }) {
  const [h, setH] = useState(480)
  return (
    <iframe title={title} srcDoc={html} sandbox="allow-same-origin" scrolling="no" className={s.mailFrame} style={{ height: h }}
      onLoad={e => {
        const d = e.currentTarget.contentDocument
        const v = d ? Math.max(d.documentElement.scrollHeight, d.body?.scrollHeight ?? 0) : 0
        if (v > 0) { setH(v); onHeight?.(v) }
      }} />
  )
}

export function LineageFixMailSent({ mail, onClose }: { mail: FixMailSent; onClose: () => void }) {
  const [on, setOn] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [paused, setPaused] = useState(false)
  const [done, setDone] = useState(0)
  const [shown, setShown] = useState(false)
  const [left, setLeft] = useState(FIX_MAIL_SECONDS)
  const [dist, setDist] = useState(0)
  const vp = useRef<HTMLDivElement>(null)
  const pausedRef = useRef(false)
  const closing = useRef(false)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose })

  // יציב בין רינדורים, כדי שרענון הטבלה מאחור לא יאפס את הספירה
  const close = useCallback(() => {
    if (closing.current) return
    closing.current = true
    setLeaving(true)
    window.setTimeout(() => onCloseRef.current(), 430)
  }, [])

  useEffect(() => {
    const raf = requestAnimationFrame(() => setOn(true))
    const timers = [150, 550, 950].map((t, i) => window.setTimeout(() => setDone(i + 1), t))
    timers.push(window.setTimeout(() => setShown(true), 1000))
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    let remaining = FIX_MAIL_SECONDS * 1000
    const iv = window.setInterval(() => {
      if (pausedRef.current) return
      remaining -= 100
      setLeft(Math.max(0, Math.ceil(remaining / 1000)))
      if (remaining <= 0) { window.clearInterval(iv); close() }
    }, 100)
    return () => { cancelAnimationFrame(raf); timers.forEach(clearTimeout); window.clearInterval(iv); document.removeEventListener('keydown', onKey) }
  }, [close])

  const setPause = (v: boolean) => { pausedRef.current = v; setPaused(v) }
  const measure = (h: number) => setDist(Math.max(0, h - (vp.current?.clientHeight ?? 0)))
  const until = dateHe(mail.expiresAt)

  const steps: [string, string][] = [
    ['נבנה הנוסח', 'הסיבה האישית'],
    ['נמסר לשרת המייל', `מאת ${mail.sender}`],
    ['נשלח', 'נרשם ביומן הפעולות'],
  ]

  return createPortal(
    <div className={`${s.scrim} ${on && !leaving ? s.scrimOn : ''} ${paused ? s.paused : ''}`}
      onClick={e => { if (e.target === e.currentTarget) close() }}>
      <div className={`${s.modal} ${s.modalB} ${leaving ? s.leaving : ''}`} role="dialog" aria-modal="true" aria-labelledby="fix-mail-sent-title"
        onMouseEnter={() => setPause(true)} onMouseLeave={() => setPause(false)}>
        <div className={s.wrap}>
          <aside className={s.aside}>
            <div>
              <h3 id="fix-mail-sent-title">{done >= 3 ? 'המייל נשלח' : 'המייל בדרך'} למשפחת {mail.recipientName}</h3>
              <p className={s.to}>אל <span className={s.ltr}>{mail.sentTo}</span></p>
            </div>
            <ol className={s.steps}>
              {steps.map(([t, sub], i) => (
                <li key={t} className={done > i ? s.done : ''}><i /><span>{t}<small>{sub}</small></span></li>
              ))}
            </ol>
            <dl className={s.dl}>
              <div><dt>נושא</dt><dd>{mail.subject}</dd></div>
              {until && <div><dt>קישור תיקון חדש</dt><dd>בתוקף עד {until}</dd></div>}
            </dl>
            <div className={s.bottom}>
              <div className={s.ring}>
                <svg viewBox="0 0 44 44" aria-hidden><circle className={s.bg} cx="22" cy="22" r="19" /><circle className={s.p} cx="22" cy="22" r="19" /></svg>
                <b>{left}</b>
              </div>
              <p>חוזרים לטבלה לבד.<br />Esc או לחיצה בחוץ סוגרים מיד.</p>
            </div>
            <button type="button" className={`${s.x} ${s.xB}`} aria-label="סגירה" onClick={close}>×</button>
          </aside>
          <section className={s.client}>
            <div className={s.chrome}><i /><i /><i /><span>תיבת הדואר של המשפחה · תצוגה</span></div>
            <div className={`${s.env} ${shown ? s.in : ''}`}>
              <p className={s.subj}>{mail.subject}</p>
              <div className={s.who}>
                <span className={s.av}>אצ</span>
                <span><b>איגוד צאצאי החתם סופר</b><br /><span className={s.ltr} style={{ fontSize: 12, color: '#94a3b8' }}>{mail.sender}</span></span>
                <span className={s.when}>עכשיו</span>
              </div>
            </div>
            <div ref={vp} className={`${s.viewport} ${s.vpB} ${shown ? `${s.in} ${s.play}` : ''}`}
              style={{ ['--dist' as string]: `${dist}px`, ['--dur' as string]: '3s' }}>
              <div className={s.reel}><MailFrame html={mail.html} title="המייל שנשלח" onHeight={measure} /></div>
            </div>
          </section>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** מאזין לשליחות ומציג את החלונית. מורכב פעם אחת בעמוד. */
export default function LineageFixMailHost({ onSent, onClosed }: { onSent?: (id: string) => void; onClosed?: (id: string) => void }) {
  const [mail, setMail] = useState<FixMailSent | null>(null)
  const cb = useRef({ onSent, onClosed })
  useEffect(() => { cb.current = { onSent, onClosed } })
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<FixMailSent>).detail
      setMail(d); cb.current.onSent?.(d.id)
    }
    window.addEventListener(FIX_MAIL_SENT_EVENT, h)
    return () => window.removeEventListener(FIX_MAIL_SENT_EVENT, h)
  }, [])
  if (!mail) return null
  return <LineageFixMailSent key={mail.id + mail.expiresAt} mail={mail} onClose={() => { setMail(null); cb.current.onClosed?.(mail.id) }} />
}
