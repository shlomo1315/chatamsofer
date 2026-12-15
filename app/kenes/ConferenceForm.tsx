'use client'
import { useEffect, useState } from 'react'
import { GEFEN_LOGO_SRC, GEFEN_LOGO_W, GEFEN_LOGO_H } from './gefenLogo'
import '../matchmakers/portal.css'
import './kenes.css'
import { responseError } from '@/lib/matchmaker/clientError'

const EMPTY = { phone: '', name: '', city: '', website: '', consent: false }
// סימון במכשיר שכבר נרשם ממנו, כדי שכניסה חוזרת לקישור תציג "כבר נרשמתם" ולא טופס חדש.
// הכפילות עצמה נחסמת בשרת לפי מספר הנייד (גם בין האתר לטלפון); זה רק נוחות.
const DONE_KEY = 'kenes-gefen-registered'
// תשובות של סינון אינטרנט בדרך (נטפרי 418, סינונים אחרים 403): הבקשה לא הגיעה אלינו
const FILTERED = new Set([403, 418])

type Sent = { res: Response; data: Record<string, unknown> }

async function send(url: string, contentType: string, body: string): Promise<Sent> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': contentType }, body })
  const data = (await res.json().catch(() => null)) ?? {}
  return { res, data }
}

// רישום לכינוס ההורים של הגפן מהאתר: אותם פרטים כמו בקו הטלפוני (נייד, שם מלא, עיר) + אישור צינתוקים.
export default function ConferenceForm() {
  const [f, setF] = useState(EMPTY)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<'' | 'ok' | 'already'>('')

  // localStorage קיים רק בדפדפן; קריאה במצב ההתחלתי הייתה יוצרת אי-התאמה מול הרינדור בשרת
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- סנכרון חד-פעמי מאחסון הדפדפן אחרי הטעינה
    try { if (localStorage.getItem(DONE_KEY)) setDone('already') } catch { /* אחסון חסום: מציגים את הטופס */ }
  }, [])

  const finish = (kind: 'ok' | 'already') => {
    try { localStorage.setItem(DONE_KEY, new Date().toISOString()) } catch { /* לא קריטי */ }
    setDone(kind)
  }

  async function submit() {
    if (busy) return
    setErr(''); setBusy(true)
    try {
      const body = JSON.stringify(f)
      let r: Sent
      try {
        r = await send('/api/conference/register', 'application/json', body)
      } catch {
        r = { res: new Response(null, { status: 403 }), data: {} }
      }
      // נחסם בדרך: ניסיון שני בנתיב חלופי שתחת דף הטופס, כטקסט פשוט
      if (FILTERED.has(r.res.status) && !r.data.error) {
        try { r = await send('/kenes/send', 'text/plain;charset=UTF-8', body) } catch { /* נשאר הכישלון הראשון */ }
      }
      const { res, data } = r
      if (res.ok) finish('ok')
      else if (res.status === 409 && data.already) finish('already')
      else setErr(responseError(res.status, data))
    } catch {
      setErr('אין חיבור לשרת. בדקו את החיבור לאינטרנט ונסו שוב.')
    } finally { setBusy(false) }
  }

  const field = (key: 'phone' | 'name' | 'city', label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="mm-f"><label htmlFor={`c-${key}`}>{label}</label>
      <input id={`c-${key}`} required value={f[key]} onChange={e => setF({ ...f, [key]: e.target.value })} {...extra} /></div>
  )

  return (
    <main className="mm kenes">
      {!done && <div className="kenes-bsd" aria-hidden>בס״ד</div>}
      {/* eslint-disable-next-line @next/next/no-img-element -- מוטמע בדף בכוונה, ראו gefenLogo.ts */}
      <img className="kenes-logo" src={GEFEN_LOGO_SRC} width={GEFEN_LOGO_W} height={GEFEN_LOGO_H}
        alt="הגפן, הקמת בתים בישראל: המרכז לענייני שידוכים" />

      {done ? <section className="mm-card mm-done" role="status">
        <div className="tick" aria-hidden>✓</div>
        {done === 'ok' ? <>
          <p className="kenes-bsd-in">בס״ד</p>
          <h1>ההרשמה שלכם נקלטה במערכת בהצלחה</h1>
          <p>בימים הקרובים תקבלו הודעה קולית עם פרטי ומיקום הכינוס - בהצלחה</p>
        </> : <>
          <h1>כבר נרשמתם לכינוס</h1>
          <p>ההרשמה שלכם קיימת במערכת, ואין צורך להירשם שוב. בימים הקרובים תקבלו הודעה קולית עם פרטי ומיקום הכינוס - בהצלחה</p>
        </>}
        <button type="button" className="kenes-again" onClick={() => {
          try { localStorage.removeItem(DONE_KEY) } catch { /* לא קריטי */ }
          setF(EMPTY); setErr(''); setDone('')
        }}>הרשמה של מספר נייד אחר</button>
      </section>

      : <form className="mm-card" onSubmit={e => { e.preventDefault(); void submit() }}>
        <h1>רישום לכינוס הורים בתקופת השידוכים</h1>
        <p>הנאומים בכינוס באידיש. ממלאים שלושה פרטים, וזהו.</p>
        {field('phone', 'מספר נייד', { type: 'tel', inputMode: 'tel', dir: 'ltr', autoComplete: 'tel', maxLength: 16, placeholder: '05XXXXXXXX' })}
        {field('name', 'שם משפחה ושם פרטי', { autoComplete: 'name', maxLength: 100 })}
        {field('city', 'עיר מגורים', { autoComplete: 'address-level2', maxLength: 100 })}
        <label className="mm-opt">
          <input type="checkbox" required checked={f.consent} onChange={e => setF({ ...f, consent: e.target.checked })} />
          <span>אנו מאשרים לקבל מהמערכת צינתוקים והודעות קוליות לנייד, על מיקום הכינוס, זמנו ועדכונים נוספים
            <small>בלי האישור לא נוכל למסור לכם את פרטי הכינוס.</small></span>
        </label>
        <input className="mm-hp" tabIndex={-1} autoComplete="off" aria-hidden name="website" value={f.website} onChange={e => setF({ ...f, website: e.target.value })} />
        {err && <div role="alert" className="mm-err">{err}</div>}
        <button className="mm-btn" disabled={busy}>{busy ? 'שולח…' : 'הרשמה לכינוס'}</button>
      </form>}
    </main>
  )
}
