'use client'
import { useEffect, useState } from 'react'
import VoiceButton from './VoiceButton'
import type { Msgs, SourceData, Meta } from './MessageList'
import { PHONE_MAP, type MapExt } from '@/lib/telephony/phoneMap'
import { SOURCE_API, type MessageSource } from '@/lib/telephony/catalog'
import { CENTER_ITEM_DEFAULT, CITY_ITEM_DEFAULT, fillItem } from '@/lib/holidayCityMenu'

type Src = Partial<Record<MessageSource, SourceData>>

// "מפת הטלפון": כל שלוחה, ובה ההודעות לפי סדר ההשמעה, עם עריכה במקום.
// הטקסטים והשמירה הם של המקורות הקיימים (אותו POST כמו בלשונית "נוסחים והקלטות").
export default function PhoneMapTab({ src, onSaved }: { src: Src; onSaved: (s: MessageSource, m: Msgs) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [regen, setRegen] = useState<MessageSource[]>([])
  const [q, setQ] = useState('')

  // קישור מבחוץ (למשל מכרטיס המוקדים בחלוקה) עם #pm-...: גלילה לשלוחה אחרי שהנוסחים נטענו.
  const holidayLoaded = !!src.holiday
  useEffect(() => {
    const id = window.location.hash.slice(1)
    if (id.startsWith('pm-') && holidayLoaded) document.getElementById(id)?.scrollIntoView()
  }, [holidayLoaded])

  // רשימת הערים החיה: אותו מקור כמו השלוחה (המוקדים הפתוחים בחלוקה האחרונה).
  const [cityList, setCityList] = useState<{ distribution: string | null; cities: { number: number; city: string; centers: { id: string; name: string }[] }[] } | null | 'err'>(null)
  useEffect(() => {
    fetch('/api/admin/phone/holiday/city-list').then((r) => r.json()).then((j) => setCityList(j.cities ? j : 'err')).catch(() => setCityList('err'))
  }, [])

  const dk = (s: MessageSource, k: string) => `${s}:${k}`
  const dirtyKeys = Object.keys(draft)

  const textOf = (s: MessageSource, m: Meta) => draft[dk(s, m.key)] ?? src[s]?.messages[m.key]?.text ?? m.defaultText
  const missingOf = (s: MessageSource, m: Meta) => (m.placeholders ?? []).filter((p) => !textOf(s, m).includes(`{${p}}`))
  const hasMissing = dirtyKeys.some((d) => {
    const [s, ...rest] = d.split(':')
    const m = src[s as MessageSource]?.meta.find((x) => x.key === rest.join(':'))
    return m ? missingOf(s as MessageSource, m).length > 0 : false
  })

  async function save() {
    setBusy(true); setNote(null)
    const sources = [...new Set(dirtyKeys.map((d) => d.split(':')[0] as MessageSource))]
    const done: MessageSource[] = []
    for (const s of sources) {
      const messages: Msgs = { ...src[s]!.messages }
      for (const d of dirtyKeys) {
        if (!d.startsWith(`${s}:`)) continue
        const k = d.slice(s.length + 1)
        messages[k] = { ...messages[k], text: draft[d] }
      }
      const r = await fetch(`${SOURCE_API[s]}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) {
        setBusy(false)
        return setNote({ ok: false, text: `${j.error ?? 'שגיאה בשמירה'}${done.length ? ' (חלק מהשינויים כבר נשמרו)' : ''}` })
      }
      onSaved(s, j.messages ?? messages)
      done.push(s)
      setDraft((p) => Object.fromEntries(Object.entries(p).filter(([d]) => !d.startsWith(`${s}:`))))
    }
    setBusy(false)
    setNote({ ok: true, text: 'נשמר. נכנס לשיחה הבאה.' })
    setRegen((p) => [...new Set([...p, ...done.filter((s) => s !== 'bookfair')])])
  }

  const needle = q.trim()
  const matches = (s: MessageSource, m: Meta) => !needle || m.label.includes(needle) || m.key.includes(needle) || textOf(s, m).includes(needle)

  function row(e: MapExt, s: MessageSource, key: string, used: Map<string, number>) {
    const m = src[s]?.meta.find((x) => x.key === key)
    if (!m || !matches(s, m)) return null
    const cur = src[s]?.messages[key]
    const text = textOf(s, m)
    const missing = missingOf(s, m)
    const changed = draft[dk(s, key)] !== undefined
    const shared = (used.get(key) ?? 0) > 1
    return (
      <div className="msg" key={key}>
        <div className="msg-h"><b>{m.label}</b><span className="slug">{key}</span></div>
        <textarea value={text} onChange={(ev) => setDraft({ ...draft, [dk(s, key)]: ev.target.value })} aria-label={m.label} />
        <div className="msg-f">
          {cur?.audio
            ? <span className="chip ok">מושמעת מהקלטה שהועלתה</span>
            : m.allowAudio
              ? <span className="chip mute">{s === 'bookfair' ? 'קול ממוחשב של טכנוליין' : 'קול ממוחשב, או בקולך אחרי הפקה'}</span>
              : <span className="chip mute">הודעה דינמית</span>}
          {text.includes('תשרי') && <span className="chip bad">נוסח של תשרי: לבדוק שמתאים לחלוקה הנוכחית</span>}
          {shared && <span className="chip warn">מופיעה בכמה שלבים בשלוחה. שינוי כאן משפיע על כולם</span>}
          {changed && regen.length === 0 && s !== 'bookfair' && <span className="chip warn">אחרי שמירה: ההקלטה תופק מחדש</span>}
          {(m.placeholders?.length ?? 0) > 0 && <>
            <span style={{ fontSize: 12, color: 'var(--ink-2)' }}>חובה להשאיר:</span>
            {m.placeholders!.map((p) => <span key={p} className="ph">{`{${p}}`}</span>)}
          </>}
          {missing.length > 0 && <span className="chip bad">חסר {missing.map((p) => `{${p}}`).join(' ')}</span>}
        </div>
        {m.hint && <p className="hint">{m.hint}</p>}
      </div>
    )
  }

  // מה המתקשר שומע ברשימה: ההקדמה ואחריה שורה לכל עיר, לפי הנוסחים הנוכחיים (כולל מה שעוד לא נשמר).
  function cityPreview(s: MessageSource) {
    const get = (k: string) => {
      const m = src[s]?.meta.find((x) => x.key === k)
      return m ? textOf(s, m) : ''
    }
    const item = get('ask_city_item') || CITY_ITEM_DEFAULT
    const centerItem = get('ask_center_item') || CENTER_ITEM_DEFAULT
    const data = cityList && cityList !== 'err' ? cityList : null
    return (
      <div className="msg" style={{ background: 'var(--bg-2, #f6f3ea)' }}>
        <div className="msg-h"><b>הרשימה כפי שהמתקשר שומע אותה עכשיו</b>
          <a className="chip mute" href="/admin/settings" target="_blank" rel="noopener">עריכת עיר ומספר: הגדרות › מוקדי חלוקה — חגים</a>
        </div>
        {cityList === 'err' && <p className="hint">טעינת הרשימה נכשלה.</p>}
        {!cityList && <p className="hint">טוען…</p>}
        {data && data.cities.length === 0 && <p className="hint">אין עכשיו מוקדים פתוחים לחלוקה האחרונה, ולכן אין רשימה.</p>}
        {data && data.cities.length > 0 && (
          <>
            <p style={{ margin: '4px 0' }}>{get('ask_city_intro')}</p>
            <ol style={{ margin: 0, paddingInlineStart: 0, listStyle: 'none' }}>
              {data.cities.map((c) => (
                <li key={c.number} style={{ padding: '2px 0' }}>
                  <span className="key">{c.number}</span>{' '}
                  {fillItem(item, { city: c.city, number: c.number })}
                  {c.centers.length > 1 && (
                    <ol style={{ margin: '2px 0 4px', paddingInlineStart: 24 }}>
                      {c.centers.map((x, i) => <li key={x.id}>{fillItem(centerItem, { center: x.name, number: i + 1 })}</li>)}
                    </ol>
                  )}
                </li>
              ))}
            </ol>
            <p className="hint">
              המספר של כל עיר נקבע במסך המוקדים (השדה &quot;מספר העיר בטלפון&quot;), והרשימה מוקראת לפי המספרים, מהקטן לגדול.
              בעיר עם כמה מוקדים המספרים רצים לפי סדר המוקדים בעיר, ואין עליהם שליטה. שם העיר והמוקד נערכים רק שם.
            </p>
          </>
        )}
      </div>
    )
  }

  function group(e: MapExt) {
    const s = e.source
    const loaded = s ? src[s] : undefined
    const used = new Map<string, number>()
    for (const st of e.stages) for (const k of st.keys) used.set(k, (used.get(k) ?? 0) + 1)
    const count = e.stages.reduce((n, st) => n + st.keys.length, 0)
    return (
      <section key={e.id} id={`pm-${e.id.replace('/', '-')}`} style={{ marginBottom: 28 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', padding: '10px 0', borderBottom: '2px solid var(--line, #ddd)' }}>
          {e.press !== '—' && <span className="key">{e.press}</span>}
          <h2 style={{ margin: 0, fontSize: 20 }}>{e.name}</h2>
          <span className="chip mute">{e.how}</span>
          {s ? <span className="chip ok">{count} הודעות לעריכה</span> : <span className="chip warn">כתוב בקוד</span>}
        </div>
        {s && !loaded && <p>טוען…</p>}
        {s && loaded && e.stages.map((st, i) => {
          const rows = st.keys.map((k) => row(e, s, k, used)).filter(Boolean)
          if (!rows.length) return null
          return (
            <div key={i} style={{ marginTop: 16 }}>
              <h3 style={{ margin: '0 0 2px', fontSize: 15 }}><span className="num">{i + 1}.</span> {st.title}</h3>
              <p className="hint" style={{ margin: '0 0 8px' }}>מתי: {st.when}</p>
              {rows}
              {st.cityList && s === 'holiday' && cityPreview(s)}
            </div>
          )
        })}
        {s && loaded && (e.legacy?.length ?? 0) > 0 && (
          <details style={{ marginTop: 16 }}>
            <summary>ישנות: {e.legacy!.length} הודעות שהקו כבר לא קורא (לא מושמעות)</summary>
            {e.legacy!.map((k) => row(e, s, k, new Map()))}
          </details>
        )}
        {!s && (e.fixed?.length ?? 0) > 0 && (
          <div style={{ marginTop: 12 }}>
            <p className="hint">הנוסחים כאן כתובים בקוד ואי אפשר לערוך אותם מהמסך. שינוי דורש שינוי בקוד.</p>
            <table className="keys"><thead><tr><th style={{ width: 150 }}>שלב</th><th>מה נשמע (בקיצור)</th></tr></thead>
              <tbody>{e.fixed!.map((f, i) => <tr key={i}><td>{f.where}</td><td>{f.text}</td></tr>)}</tbody></table>
          </div>
        )}
      </section>
    )
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        <p style={{ margin: 0, flex: 1, minWidth: 240 }}>
          כל שלוחה בקו, ובה כל מה שהמתקשר שומע לפי הסדר. עורכים את הטקסט ישר כאן ולוחצים «שמור שינויים».
        </p>
        <input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="חיפוש בנוסחים" aria-label="חיפוש בנוסחים" style={{ padding: '6px 10px', minWidth: 200 }} />
      </div>
      <nav style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 }} aria-label="קפיצה לשלוחה">
        {PHONE_MAP.map((e) => <a key={e.id} className="chip mute" href={`#pm-${e.id.replace('/', '-')}`}>{e.press !== '—' ? `${e.press} · ` : ''}{e.name}</a>)}
      </nav>

      {PHONE_MAP.map(group)}

      <div style={{ position: 'sticky', bottom: 0, background: 'var(--bg, #fff)', padding: '10px 0', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--line, #ddd)' }}>
        <button className="btn pri" disabled={!dirtyKeys.length || busy || hasMissing} onClick={save}>
          {busy ? 'שומר…' : `שמור שינויים${dirtyKeys.length ? ` (${dirtyKeys.length})` : ''}`}
        </button>
        {dirtyKeys.length > 0 && <button className="btn ghost" onClick={() => setDraft({})}>ביטול</button>}
        {note && <span className={`chip ${note.ok ? 'ok' : 'bad'}`}>{note.text}</span>}
      </div>
      {regen.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <p className="hint">הטקסט נשמר, וההקלטה שלו בקולך נוצרת מחדש ברקע. עד שתסתיים, נשמע הקול הממוחשב. אפשר להפעיל ידנית:</p>
          <VoiceButton />
        </div>
      )}
    </div>
  )
}
