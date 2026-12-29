'use client'

// ─────────────────────────────────────────────────────────────────────────────
// לשונית "אימות מול הספרים": תמונת מצב → הכרעות (שאלה אחת בכל פעם) → יומן.
//
// 🔴 ההכרעה היא על *שם*, לא על משפחה, ונשמרת בלבד: המסך אינו משנה סטטוס של
// צומת או של משפחה. המספרים בכל שלושת השלבים באים מ-buildVerifyView אחד.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useMemo, useState } from 'react'
import { fmt } from '@/lib/lineageShell'
import type { SourceVerifyReport } from '@/lib/lineageSourceVerify'
import FamilyLookup from './FamilyLookup'
import { buildVerifyView, DECISION_LABEL, type Decision, type DecisionRow, type QueueItem } from '@/lib/lineageSourceDecisions'

type Step = 'family' | 'overview' | 'decide' | 'log'
interface Payload { report: SourceVerifyReport; decisions: DecisionRow[]; decisionsReady: boolean }

const STEPS: { v: Step; t: string; d: string }[] = [
  { v: 'family', t: 'בדיקת משפחה', d: 'לפי ת"ז או שם' },
  { v: 'overview', t: 'תמונת מצב', d: 'מה תקין ומה מחכה' },
  { v: 'decide', t: 'הכרעות', d: 'שאלה אחת בכל פעם' },
  { v: 'log', t: 'יומן ותחזוקה', d: 'מה הוכרע, ומה נשאר' },
]
const KIND_LABEL = { full: 'בספר יש רשימת ילדים מלאה', partial: 'בספר רשימה חלקית' } as const
const parentLabel = (i: QueueItem) => i.parent.name + (i.parent.spouse ? ` ו${i.parent.spouse}` : '')
const DEC_CLASS: Record<Decision, string> = { yes: 'ok', no: 'bad', later: 'gold' }

export default function VerifyTab({ onLocate }: { onLocate: (id: string) => void }) {
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [step, setStep] = useState<Step>('family')
  const [curKey, setCurKey] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  // נטען מחדש בכל שינוי של reload; ה-setState רק אחרי התשובה, לא בגוף ה-effect.
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let live = true
    fetch('/api/admin/lineage/source-verify', { cache: 'no-store' })
      .then(async res => ({ ok: res.ok, json: await res.json().catch(() => null) }))
      .then(({ ok, json }) => {
        if (!live) return
        if (!ok || !json?.report) setError(json?.error ?? 'שגיאה בטעינת האימות')
        else { setError(null); setData(json as Payload) }
      })
      .catch(() => { if (live) setError('שגיאה בטעינת האימות') })
    return () => { live = false }
  }, [reload])

  const view = useMemo(() => (data ? buildVerifyView(data.report, data.decisions) : null), [data])

  const stepsNav = (
    <nav className="vf-steps" aria-label="שלבי האימות">
      {STEPS.map((s, i) => (
        <button key={s.v} className={step === s.v ? 'on' : ''} aria-pressed={step === s.v} onClick={() => setStep(s.v)}>
          <span className="n" aria-hidden="true">{i + 1}</span>
          <span><b>{s.t}</b><small>{s.d}</small></span>
        </button>
      ))}
    </nav>
  )
  if (step === 'family') return <div className="vf">{stepsNav}<FamilyLookup onLocate={onLocate} /></div>
  if (error) return <div className="vf">{stepsNav}<div className="card vf-msg" role="alert">{error} <button className="btn" onClick={() => { setError(null); setReload(n => n + 1) }}>לנסות שוב</button></div></div>
  if (!data || !view) return <div className="vf">{stepsNav}<div className="card vf-msg" aria-busy="true">בודק את העץ מול הספרים…</div></div>

  const { report } = data
  const { items, open, totals } = view
  const cur: QueueItem | null = items.find(i => i.key === curKey) ?? open[0] ?? items[0] ?? null
  const pos = cur ? items.indexOf(cur) : -1
  const decided = items.filter(i => i.decision)
  const maxBranch = Math.max(1, ...view.branches.map(b => b.total))
  const go = (delta: number) => { const n = items[pos + delta]; if (n) { setCurKey(n.key); setNote(''); setSaveError(null) } }

  const save = async (item: QueueItem, decision: Decision) => {
    setBusy(true); setSaveError(null)
    try {
      const res = await fetch('/api/admin/lineage/source-verify', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: item.key, parentPersonId: item.parent.id, label: item.label, decision, note, families: item.families }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok) { setSaveError(json?.error ?? 'שמירת ההכרעה נכשלה'); return }
      // הפריט הפתוח הבא אחרי הנוכחי, לפי הסדר שלפני השמירה.
      const next = items.slice(pos + 1).find(i => !i.decision) ?? open.find(i => i.key !== item.key) ?? null
      setData(d => d && { ...d, decisions: [...d.decisions.filter(x => x.key !== item.key), json.row as DecisionRow] })
      setCurKey(next?.key ?? item.key); setNote('')
    } catch { setSaveError('שמירת ההכרעה נכשלה') } finally { setBusy(false) }
  }
  const undo = async (key: string) => {
    setBusy(true); setSaveError(null)
    try {
      const res = await fetch(`/api/admin/lineage/source-verify?key=${encodeURIComponent(key)}`, { method: 'DELETE' })
      const json = await res.json().catch(() => null)
      if (!res.ok) { setSaveError(json?.error ?? 'ביטול ההכרעה נכשל'); return }
      setData(d => d && { ...d, decisions: d.decisions.filter(x => x.key !== key) })
    } catch { setSaveError('ביטול ההכרעה נכשל') } finally { setBusy(false) }
  }

  const upcoming = cur ? items.slice(Math.max(0, pos - 1), pos + 7) : []

  return (
    <div className="vf">
      {stepsNav}

      {!data.decisionsReady && (
        <div className="vf-warn" role="status">טבלת ההכרעות עוד לא הוקמה במסד, ולכן אפשר לצפות אך לא לשמור הכרעות.</div>
      )}

      {step === 'overview' && (
        <>
          <div className="vf-three">
            <div className="vf-big ok"><span>תקין</span><b>{fmt(totals.ok)}</b><p>משפחות שמתחברות לענף שמופיע בספרים. אין מה לעשות.</p></div>
            <div className="vf-big wait"><span>מחכות להכרעה שלך</span><b>{fmt(totals.waiting)}</b><p>משפחות שתלויות ב-{fmt(open.length)} שמות. מכריעים על שם, והמשפחות מסתדרות יחד.</p></div>
            <div className="vf-big bad"><span>חסר מידע</span><b>{fmt(totals.missing)}</b>
              <p>{fmt(report.families.byVerdict.none)} בלי שיוך לעץ, {fmt(report.families.byVerdict.gen2)} שהדור השני שלהן אינו מילדי החתם סופר{report.families.byVerdict.detached > 0 ? `, ${fmt(report.families.byVerdict.detached)} מנותקות מהשורש` : ''}.</p></div>
          </div>
          {(totals.wrong > 0 || totals.inquiry > 0) && (
            <div className="vf-sub">הוכרעו כטעות ברישום: {fmt(totals.wrong)} משפחות · בבירור: {fmt(totals.inquiry)} משפחות</div>
          )}

          {open.length > 0 && (
            <div className="vf-cta">
              <div><b>{fmt(Math.min(20, open.length))} ההכרעות הראשונות מסדירות {fmt(view.top20Families)} משפחות</b>
                <small>ההכרעות ממוינות לפי מספר המשפחות שתלויות בהן, מהגדולה לקטנה.</small></div>
              <button onClick={() => { setCurKey(open[0].key); setStep('decide') }}>להתחיל להכריע</button>
            </div>
          )}

          <div className="card vf-card">
            <h3>המצב לפי ענף</h3>
            <p className="vf-mute">ילדי החתם סופר שבספרים, ומספר המשפחות שנרשמו דרך כל אחד.</p>
            {view.branches.map(b => (
              <div className="vf-branch" key={b.id}>
                <div><b>{b.name}</b><small>{fmt(b.total)} משפחות · {b.source}</small></div>
                <div className="vf-bar" role="img" aria-label={`${fmt(b.ok)} תקין, ${fmt(b.total - b.ok)} לא סודרו`}>
                  <i style={{ width: `${(b.ok / maxBranch) * 100}%` }} /><i className="w" style={{ width: `${((b.total - b.ok) / maxBranch) * 100}%` }} />
                </div>
                <div><span><b className="okc">{fmt(b.ok)}</b> תקין · <b className="wc">{fmt(b.waiting)}</b> מחכות</span>
                  <small>{b.openNames > 0 ? `${fmt(b.openNames)} שמות להכרעה` : 'אין הכרעות פתוחות'}</small></div>
              </div>
            ))}
          </div>
        </>
      )}

      {step === 'decide' && (cur ? (
        <>
          <div className="vf-head">
            <div><b>הכרעה {fmt(pos + 1)} מתוך {fmt(items.length)}</b> · הוכרעו {fmt(decided.length)} · נותרו {fmt(open.length)}</div>
            <div className="vf-nav">
              <button className="btn" disabled={pos <= 0} onClick={() => go(-1)}>הקודמת</button>
              <button className="btn" disabled={pos >= items.length - 1} onClick={() => go(1)}>הבאה</button>
            </div>
          </div>

          <div className="card vf-q">
            <div className="vf-chips">
              <span className="chip w">{fmt(cur.families)} משפחות תלויות בהכרעה</span>
              <span className="chip">{KIND_LABEL[cur.kind]}</span>
              {cur.decision && <span className={`chip ${DEC_CLASS[cur.decision]}`}>הוכרע: {DECISION_LABEL[cur.decision]}</span>}
            </div>
            <h2>האם {cur.label} מילדי {parentLabel(cur)}?</h2>

            <div className="vf-two">
              <div className="vf-side">
                <span>מה רשמו המשפחות</span>
                <b>{cur.label}</b>
                <p>דור {cur.gen} · נרשם תחת {parentLabel(cur)}</p>
                <small>החתם סופר › {cur.path.join(' › ')} › {cur.label}</small>
                <button className="btn" onClick={() => onLocate(cur.nodeIds[0])}>להציג בעץ</button>
              </div>
              <div className="vf-side book">
                <span>מה כתוב בספר על ילדי ההורה</span>
                <ul>{cur.listedKids.map(k => <li key={k}>{k}</li>)}</ul>
                <small className="src">{cur.parent.source}</small>
              </div>
            </div>
            <div className="vf-note">
              {cur.kind === 'full'
                ? `בספר רשומים ${fmt(cur.listedKids.length)} ילדים להורה הזה, והשם שנרשם אינו ביניהם. או שהנרשמים טעו בענף, או שהספר חסר.`
                : `בספר ${cur.listedKids.length === 1 ? 'נזכר רק אחד' : `נזכרים רק ${fmt(cur.listedKids.length)}`} מילדי ההורה, ולכן אי אפשר לשלול את השם שנרשם.`}
              {cur.statuses.includes('verified') && ' הצומת מאושר היום בעץ.'}
            </div>

            <label className="vf-lbl" htmlFor="vf-note">הערה (לא חובה): מקור נוסף, או למי לפנות</label>
            <input id="vf-note" className="vf-in" value={note} maxLength={1000} onChange={e => setNote(e.target.value)} />

            <div className="vf-acts">
              <button className="yes" disabled={busy || !data.decisionsReady} onClick={() => void save(cur, 'yes')}><b>כן, זה ילד שלהם</b><small>השם נחשב מאומת, והמשפחות תקינות</small></button>
              <button className="no" disabled={busy || !data.decisionsReady} onClick={() => void save(cur, 'no')}><b>לא, טעות ברישום</b><small>השם מסומן כטעות, לטיפול מול המשפחות</small></button>
              <button className="later" disabled={busy || !data.decisionsReady} onClick={() => void save(cur, 'later')}><b>צריך בירור</b><small>עובר לרשימת הבירור, עם ההערה</small></button>
            </div>
            {saveError && <div className="vf-err" role="alert">{saveError}</div>}
            <p className="vf-mute">ההכרעה נרשמת ביומן וניתנת לביטול. היא אינה משנה כרגע את סטטוס המשפחות.</p>
          </div>

          <div className="card vf-card">
            <p className="vf-mute"><b>ההכרעות בתור</b></p>
            {upcoming.map(it => (
              <button key={it.key} className={`vf-row ${it.key === cur.key ? 'on' : ''}`} onClick={() => { setCurKey(it.key); setNote(''); setSaveError(null) }}>
                <span className="n">{fmt(items.indexOf(it) + 1)}</span>
                <span><b>{it.label}</b> · מילדי {parentLabel(it)}?</span>
                <span className={it.decision ? DEC_CLASS[it.decision] : 'wc'}>{it.decision ? DECISION_LABEL[it.decision] : `${fmt(it.families)} משפחות`}</span>
              </button>
            ))}
          </div>
        </>
      ) : <div className="card vf-msg">אין שמות להכרעה: כל המשפחות מתחברות לענף מתועד.</div>)}

      {step === 'log' && (
        <div className="vf-cols">
          <div className="card vf-card">
            <h3>מה הוכרע</h3>
            <p className="vf-mute">כל הכרעה נשמרת עם ההערה ומספר המשפחות, וניתנת לביטול.</p>
            {decided.length === 0 && <p className="vf-mute">עדיין לא הוכרע דבר.</p>}
            {decided.map(it => {
              const row = data.decisions.find(d => d.key === it.key)
              return (
                <div className="vf-log" key={it.key}>
                  <div><b>{it.label}</b>
                    <small><span className={DEC_CLASS[it.decision as Decision]}>{DECISION_LABEL[it.decision as Decision]}</span> · {fmt(it.families)} משפחות · תחת {parentLabel(it)}{row?.note ? ` · ${row.note}` : ''}</small></div>
                  <button className="btn" disabled={busy} onClick={() => void undo(it.key)}>ביטול</button>
                </div>
              )
            })}
            {saveError && <div className="vf-err" role="alert">{saveError}</div>}
          </div>
          <div className="card vf-card">
            <h3>תחזוקת עץ המקור</h3>
            <p className="vf-mute">דברים שאינם חוסמים משפחות, אבל משפרים את הדיוק.</p>
            <div className="vf-stat"><b>{fmt(report.toAdd.filter(a => a.families > 0).length)}</b><span>אנשים שמופיעים בספר ואין להם צומת מאושר ({fmt(report.toAdd.reduce((s, a) => s + a.families, 0))} משפחות נרשמו דרכם)</span></div>
            <div className="vf-stat"><b>{fmt(report.rejectedInBooks.filter(r => !r.verifiedTwin).length)}</b><span>צמתים שנדחו, אף שהאדם מופיע בספר ואין לו צומת מאושר אחר</span></div>
            <div className="vf-stat"><b>{fmt(report.rejectedInBooks.filter(r => r.verifiedTwin).length)}</b><span>צמתים שנדחו והם כתיב אחר של אדם מאושר</span></div>
            <div className="vf-stat"><b>{fmt(report.weak.length)}</b><span>זיהויי שם לא ודאיים, שכדאי לאשר ידנית</span></div>
            <div className="vf-stat"><b>{fmt(report.gen2.length)}</b><span>שמות שנרשמו כדור 2 ואינם מילדי החתם סופר</span></div>
            <div className="vf-stat"><b>{fmt(report.inBooksNoNode)}</b><span>אנשים בספרים (דורות 2–5) שאין להם צומת בעץ</span></div>
            <p className="vf-mute">עץ המקור: {fmt(report.sourcePersons)} אנשים, גרסה {report.sourceVersion}. הספרים מפרטים בעיקר עד דור 4–5; מתחת לזה ההוכחה היא מסמכי המשפחה.</p>
          </div>
        </div>
      )}
    </div>
  )
}
