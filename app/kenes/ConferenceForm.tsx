'use client'
import { useState } from 'react'
import '../matchmakers/portal.css'
import { responseError } from '@/lib/matchmaker/clientError'

const EMPTY = { phone: '', name: '', city: '', website: '' }

// רישום לכנס השדכנים מהאתר: אותם פרטים כמו בקו הטלפוני (נייד, שם מלא, עיר).
export default function ConferenceForm() {
  const [f, setF] = useState(EMPTY)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<'' | 'ok' | 'already'>('')

  async function submit() {
    setErr(''); setBusy(true)
    try {
      const res = await fetch('/api/conference/register', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f),
      })
      const data = (await res.json().catch(() => null)) ?? {}
      if (res.ok) setDone('ok')
      else if (res.status === 409 && data.already) setDone('already')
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
    <main className="mm">
      <div className="mm-brand"><div className="mm-mark" aria-hidden>ש</div><div><b>כנס השדכנים</b><span>בית החתם סופר</span></div></div>

      {done ? <section className="mm-card mm-done" role="status">
        <div className="tick" aria-hidden>✓</div>
        <h1>{done === 'ok' ? 'ההרשמה נקלטה בהצלחה' : 'כבר נרשמתם לכנס'}</h1>
        <p>{done === 'ok' ? 'תודה, נתראה בכנס.' : 'מספר הנייד הזה כבר רשום, אין צורך להירשם שוב.'}</p>
      </section>

      : <form className="mm-card" onSubmit={e => { e.preventDefault(); void submit() }}>
        <h1>רישום לכנס השדכנים</h1>
        <p>ממלאים שלושה פרטים, וזהו.</p>
        {field('phone', 'מספר נייד', { type: 'tel', inputMode: 'tel', dir: 'ltr', autoComplete: 'tel', maxLength: 16, placeholder: '05XXXXXXXX' })}
        {field('name', 'שם משפחה ושם פרטי', { autoComplete: 'name', maxLength: 100 })}
        {field('city', 'עיר מגורים', { autoComplete: 'address-level2', maxLength: 100 })}
        <input className="mm-hp" tabIndex={-1} autoComplete="off" aria-hidden name="website" value={f.website} onChange={e => setF({ ...f, website: e.target.value })} />
        {err && <div role="alert" className="mm-err">{err}</div>}
        <button className="mm-btn" disabled={busy}>{busy ? 'שולח…' : 'הרשמה לכנס'}</button>
      </form>}
    </main>
  )
}
