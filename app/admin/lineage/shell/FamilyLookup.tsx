'use client'

// ─────────────────────────────────────────────────────────────────────────────
// "בדיקת משפחה": מקלידים ת"ז או שם, ומקבלים את פרטי המשפחה ואת התשובה מול
// הספרים — דור אחר דור. קריאה בלבד.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, type FormEvent } from 'react'
import Link from 'next/link'
import { STATUS_LABEL } from '@/lib/lineageSystemStatus'
import { ANSWER_LABEL, ANSWER_TONE, type FamilyTrace, type Rung, type RungState } from '@/lib/lineageFamilyTrace'

interface Family {
  id: string; name: string; idNumber: string | null; spouseName: string | null; spouseIdNumber: string | null
  phone: string | null; email: string | null; city: string | null; children: number
  status: string; deepReviewReason: string | null; rejectionReason: string | null
  active: boolean; source: string | null; registeredAt: string | null
  written: string[]; trace: FamilyTrace
}

const RUNG_LABEL: Record<RungState, string> = {
  book: 'מופיע בספר',
  not_listed: 'אינו ברשימת הילדים שבספר',
  partial: 'אינו בין הילדים שנזכרים בספר (רשימה חלקית)',
  beyond: 'הספר אינו מפרט את ילדי ההורה',
  not_child: 'אינו מילדי החתם סופר',
  below: 'מתחת לגבול הספרים',
}
const RUNG_TONE: Record<RungState, string> = { book: 'ok', not_listed: 'bad', partial: 'wait', beyond: 'mute', not_child: 'bad', below: 'mute' }
const DEC_TEXT = { yes: 'הוכרע: אושר', no: 'הוכרע: טעות ברישום', later: 'בבירור' } as const
const NODE_STATUS: Record<string, string> = { verified: 'צומת מאושר', pending: 'צומת ממתין', rejected: 'צומת נדחה' }
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('he-IL') : '')

function RungRow({ r }: { r: Rung }) {
  return (
    <li className={`fl-rung ${RUNG_TONE[r.state]}`}>
      <span className="g">דור {r.generation}</span>
      <div>
        <b>{r.name}</b>
        <small>
          <span className="rs">{RUNG_LABEL[r.state]}</span>
          {r.person && r.generation > 1 && <> · בספר: {r.person.name}{r.person.spouse ? ` + ${r.person.spouse}` : ''} · {r.person.source}</>}
          {r.level && r.level !== 'sure' && <> · זיהוי השם אינו ודאי</>}
          {r.decision && <> · {DEC_TEXT[r.decision]}</>}
          {' · '}{NODE_STATUS[r.status] ?? r.status}
        </small>
        {r.listedKids && r.listedKids.length > 0 && r.state !== 'beyond' && (
          <details><summary>הילדים שבספר ({r.listedKids.length})</summary><ul>{r.listedKids.map(k => <li key={k}>{k}</li>)}</ul></details>
        )}
      </div>
    </li>
  )
}

export default function FamilyLookup({ onLocate }: { onLocate: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [res, setRes] = useState<{ families: Family[]; more: boolean; q: string } | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)

  const search = async (e: FormEvent) => {
    e.preventDefault()
    const term = q.trim()
    if (term.replace(/\s/g, '').length < 2) { setError('יש להקליד לפחות שני תווים'); return }
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/api/admin/lineage/source-verify/family?q=${encodeURIComponent(term)}`, { cache: 'no-store' })
      const json = await r.json().catch(() => null)
      if (!r.ok || !json?.families) { setError(json?.error ?? 'החיפוש נכשל'); return }
      setRes({ families: json.families, more: !!json.more, q: term })
      setOpenId(json.families.length === 1 ? json.families[0].id : null)
    } catch { setError('החיפוש נכשל') } finally { setBusy(false) }
  }

  const fams = res?.families ?? []
  const cur = fams.find(f => f.id === openId) ?? null

  return (
    <>
      <form className="card fl-search" onSubmit={search} role="search">
        <label htmlFor="fl-q">מספר זהות או שם</label>
        <div>
          <input id="fl-q" value={q} onChange={e => setQ(e.target.value)} placeholder="למשל 012345678, או שם משפחה ושם פרטי" autoComplete="off" maxLength={80} />
          <button type="submit" disabled={busy}>{busy ? 'מחפש…' : 'לבדוק'}</button>
        </div>
        <small>אפשר להקליד ת&quot;ז של הבעל או של האשה, חלק מהמספר (ארבע ספרות ומעלה), או כמה מילים מהשם.</small>
        {error && <p className="vf-err" role="alert">{error}</p>}
      </form>

      {res && fams.length === 0 && <div className="card vf-msg">לא נמצאה משפחה שמתאימה ל&quot;{res.q}&quot;.</div>}

      {fams.length > 1 && (
        <div className="card vf-card">
          <p className="vf-mute"><b>נמצאו {fams.length}{res?.more ? '+' : ''} משפחות.</b> לחיצה על שורה מציגה את הפירוט.{res?.more ? ' יש עוד תוצאות; כדאי לדייק את החיפוש.' : ''}</p>
          {fams.map(f => (
            <button key={f.id} className={`fl-hit ${f.id === openId ? 'on' : ''}`} onClick={() => setOpenId(f.id)}>
              <span><b>{f.name}</b><small>{[f.idNumber && `ת"ז ${f.idNumber}`, f.spouseName && `אשה: ${f.spouseName}`, f.city].filter(Boolean).join(' · ')}</small></span>
              <span className={`fl-tag ${ANSWER_TONE[f.trace.answer]}`}>{ANSWER_LABEL[f.trace.answer]}</span>
            </button>
          ))}
        </div>
      )}

      {cur && (
        <div className="card fl-fam">
          <div className={`fl-answer ${ANSWER_TONE[cur.trace.answer]}`}>
            <span>האם הייחוס מאומת מול הספרים?</span>
            <b>{ANSWER_LABEL[cur.trace.answer]}</b>
            <p>{cur.trace.explain}</p>
            {cur.trace.hasWeakMatch && <p>שימו לב: באחד הדורות זיהוי השם מול הספר אינו ודאי.</p>}
          </div>

          <div className="fl-head">
            <h3>{cur.name}</h3>
            <Link className="btn" href={`/admin/beneficiaries/${cur.id}`}>לכרטיס המשפחה</Link>
          </div>
          <dl className="fl-facts">
            <div><dt>מספר זהות</dt><dd>{cur.idNumber || 'לא נרשם'}</dd></div>
            <div><dt>אשה</dt><dd>{cur.spouseName || 'לא נרשם'}{cur.spouseIdNumber ? ` · ${cur.spouseIdNumber}` : ''}</dd></div>
            <div><dt>סטטוס במערכת</dt><dd>{STATUS_LABEL[cur.status] ?? cur.status}{cur.active ? '' : ' · לא פעיל'}</dd></div>
            <div><dt>ילדים</dt><dd>{cur.children}</dd></div>
            <div><dt>טלפון</dt><dd>{cur.phone || 'לא נרשם'}</dd></div>
            <div><dt>מייל</dt><dd>{cur.email || 'לא נרשם'}</dd></div>
            <div><dt>עיר</dt><dd>{cur.city || 'לא נרשם'}</dd></div>
            <div><dt>נרשם</dt><dd>{day(cur.registeredAt) || 'לא ידוע'}</dd></div>
          </dl>
          {(cur.deepReviewReason || cur.rejectionReason) && (
            <p className="vf-note">{cur.deepReviewReason && <>סיבת הבדיקה המעמיקה: {cur.deepReviewReason}. </>}{cur.rejectionReason && <>סיבת הדחייה: {cur.rejectionReason}.</>}</p>
          )}

          <h4>סדר הדורות, דור אחר דור</h4>
          {cur.trace.rungs.length > 0 ? (
            <>
              <ol className="fl-ladder">{cur.trace.rungs.map(r => <RungRow key={r.nodeId} r={r} />)}</ol>
              <button className="btn" onClick={() => onLocate(cur.trace.rungs[cur.trace.rungs.length - 1].nodeId)}>להציג בעץ</button>
            </>
          ) : cur.written.length > 0 ? (
            <>
              <p className="vf-mute">אין למשפחה צומת תקין בעץ. זה מה שנרשם אצלה:</p>
              <ol className="fl-ladder">{cur.written.map((n, i) => <li key={i} className="fl-rung mute"><span className="g">{i + 1}</span><div><b>{n}</b></div></li>)}</ol>
            </>
          ) : <p className="vf-mute">לא נרשם למשפחה סדר דורות.</p>}
        </div>
      )}
    </>
  )
}
