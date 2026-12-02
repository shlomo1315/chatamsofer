'use client'
import { useEffect, useState } from 'react'
import { describeVoiceSync, type VoiceReply } from '@/lib/telephony/voiceSummary'

type Switch = { env: boolean; setting: boolean; effective: boolean }

// יוצר בקול של שלמה את ההודעות הקבועות שעדיין אין להן הקלטה (יכול לקחת כדקה),
// ומדליק/מכבה את ההשמעה שלהן בשיחה (אחרי בדיקת בטיחות).
export default function VoiceButton() {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [sw, setSw] = useState<Switch | null>(null)
  const [swBusy, setSwBusy] = useState(false)
  const [swNote, setSwNote] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    let alive = true
    const t = setTimeout(() => {
      fetch('/api/admin/phone/voice/switch').then((r) => r.json()).then((j) => { if (alive && j && !j.error) setSw(j) }).catch(() => {})
    }, 0)
    return () => { alive = false; clearTimeout(t) }
  }, [])

  async function run() {
    setBusy(true); setNote(null)
    try {
      const r = await fetch('/api/admin/phone/voice', { method: 'POST' })
      const j: VoiceReply = await r.json().catch(() => ({}))
      setNote(describeVoiceSync(r.ok, j))
    } catch {
      setNote({ ok: false, text: 'היצירה נכשלה. בדקו חיבור ונסו שוב.' })
    }
    setBusy(false)
  }

  async function toggle() {
    if (!sw) return
    const on = !sw.setting
    setSwBusy(true); setSwNote(null)
    try {
      const r = await fetch('/api/admin/phone/voice/switch', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }),
      })
      const j = await r.json().catch(() => ({}))
      if (j && typeof j.effective === 'boolean') setSw({ env: j.env, setting: j.setting, effective: j.effective })
      setSwNote(r.ok
        ? { ok: true, text: on ? 'ההשמעה בקולך הודלקה. התקשרו ובדקו.' : 'ההשמעה בקולך כובתה. חזרנו לקול הרגיל.' }
        : { ok: false, text: `לא הודלק: ${j?.error ?? 'הבדיקה נכשלה'}. השיחות נשארות בקול הרגיל.` })
    } catch {
      setSwNote({ ok: false, text: 'הפעולה נכשלה. בדקו חיבור ונסו שוב.' })
    }
    setSwBusy(false)
  }

  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
      <button className="btn" disabled={busy} onClick={run}>{busy ? 'יוצר הקלטות… (עד דקה)' : 'צור הקלטות בקולי'}</button>
      {note && <span className={`chip ${note.ok ? 'ok' : 'bad'}`} role="status">{note.text}</span>}
      <p className="hint" style={{ flexBasis: '100%', margin: 0 }}>ההודעות הקבועות של התפריט, החגים והיולדות מושמעות בקול שלך. אחרי שינוי נוסח אפשר ללחוץ שוב.</p>
      <div style={{ flexBasis: '100%', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="btn" disabled={!sw || swBusy} onClick={toggle}>
          {swBusy ? 'בודק…' : sw?.setting ? 'כבה השמעה בקולי' : 'הדלק השמעה בקולי'}
        </button>
        {sw && <span className={`chip ${sw.effective ? 'ok' : ''}`} role="status">
          {sw.effective ? 'השיחות מושמעות בקולך' : 'השיחות בקול הרגיל של טכנוליין'}
          {sw.env && !sw.setting ? ' (דלוק במשתנה סביבה)' : ''}
        </span>}
        {swNote && <span className={`chip ${swNote.ok ? 'ok' : 'bad'}`} role="status">{swNote.text}</span>}
      </div>
      <p className="hint" style={{ flexBasis: '100%', margin: 0 }}>סדר הפעולות: 1) צור הקלטות בקולי. 2) הדלק השמעה בקולי (המערכת בודקת שהקבצים נטענים כשמע, ואם לא, לא תדלק). 3) התקשרו ובדקו.</p>
    </div>
  )
}
