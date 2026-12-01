'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { filterRows, planBulkRejection, rangeIds, treeOrder, type BulkBatch, type RowFilter } from '@/lib/lineageBulkReject'
import type { NewTreeNode } from '@/lib/lineageNewTree'
import { NEW_TREE_CSS } from '../new-tree.css'

interface SlimNode { id: string; name: string; parent_id: string | null; generation: number; status: string; relation: string | null }
type Batch = BulkBatch & { by: string }
interface Payload { nodes: SlimNode[]; rejectBatches: Batch[] }
interface Preview { families: number; nodes: number; levels: number; registrants: number; registrantsByIdNumber: number }

const SHOWN = 300
const fmt = (n: number) => n.toLocaleString('en-US')
const STATUS_LABEL: Record<string, string> = { verified: 'מאושר', rejected: 'נדחה' }
const statusLabel = (s: string | null) => STATUS_LABEL[s ?? ''] ?? 'ממתין'

function when(iso: string) {
  return new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
}

const CSS = `
.nt .bk-help{padding:var(--s4) var(--s5);margin-bottom:var(--s5)}
.nt .bk-help ol{margin:var(--s2) 0 0;padding-inline-start:var(--s5);font-size:var(--t0);color:var(--mut)}
.nt .bk-help b{color:var(--ink)}
.nt .bk-tools{display:flex;flex-wrap:wrap;gap:var(--s2);margin-bottom:var(--s3);align-items:center}
.nt .bk-tools input,.nt .bk-tools select,.nt .bk-reason{min-height:44px;border:1px solid var(--line);background:#fff;border-radius:8px;padding:8px 12px;font:inherit;color:var(--ink)}
.nt .bk-tools input.sm{width:84px}
.nt .bk-btn{min-height:44px;padding:8px 16px;border-radius:8px;border:1px solid var(--line);background:#fff;font-weight:700}
.nt .bk-btn.pri{background:var(--acc);border-color:var(--acc);color:#fff}
.nt .bk-btn:disabled{opacity:.5;cursor:not-allowed}
.nt .bk-list{max-height:520px;overflow:auto;background:#fff;border:1px solid var(--line);border-radius:8px}
.nt .bk-row{display:grid;grid-template-columns:44px 52px 1fr auto;gap:var(--s2);align-items:center;min-height:44px;padding:0 var(--s3);border-top:1px solid var(--line);cursor:pointer}
.nt .bk-row:first-child{border-top:0}
.nt .bk-row.on{background:#f6e9e6}
.nt .bk-row input{width:20px;height:20px;accent-color:var(--acc)}
.nt .bk-row .ix{color:var(--mut);font-size:var(--t0)}
.nt .bk-row .gn{color:var(--acc);font-weight:700;font-size:var(--t0)}
.nt .bk-side{padding:var(--s5);position:sticky;top:64px}
.nt .bk-side h2{font:900 var(--t3)/1.2 'Frank Ruhl Libre',serif;margin:0 0 var(--s3)}
.nt .bk-reason{width:100%;min-height:84px;margin-bottom:var(--s3)}
.nt .bk-sum{list-style:none;margin:0 0 var(--s3);padding:0}
.nt .bk-sum li{display:flex;justify-content:space-between;padding:6px 0;border-top:1px solid var(--line)}
.nt .bk-ok{color:var(--ok);font-weight:700}
.nt .bk-confirm{display:flex;gap:var(--s2);align-items:flex-start;margin:var(--s3) 0;font-weight:700}
.nt .bk-confirm input{width:20px;height:20px;margin-top:2px;accent-color:var(--acc)}
.nt .bk-log{margin-top:var(--s5);padding:var(--s4) var(--s5)}
.nt .bk-log li{display:grid;grid-template-columns:1fr auto;gap:var(--s3);align-items:center;padding:var(--s3) 0;border-top:1px solid var(--line)}
.nt .bk-log ul{list-style:none;margin:0;padding:0}
.nt .bk-log small{display:block;color:var(--mut)}
@media(max-width:860px){.nt .grid{grid-template-columns:1fr}.nt .bk-side{position:static}}
`

export default function BulkRejectPage() {
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<RowFilter>({ generation: null, q: '', status: 'all' })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/lineage/new-tree', { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j) { setError(j?.error ?? 'שגיאה בטעינת העץ'); return }
      setData(j as Payload); setError('')
    } catch { setError('שגיאת רשת בטעינת העץ') }
  }, [])
  useEffect(() => { void Promise.resolve().then(load) }, [load])

  const nodes = useMemo<NewTreeNode[]>(() =>
    (data?.nodes ?? []).map(n => ({ ...n, approved_at: null, approved_by: null, approval_source: null, approval_note: null })), [data])
  const ordered = useMemo(() => treeOrder(nodes), [nodes])
  const rows = useMemo(() => filterRows(ordered, filter), [ordered, filter])
  const generations = useMemo(() => [...new Set(nodes.map(n => n.generation))].sort((a, b) => a - b), [nodes])
  const plan = useMemo(() => planBulkRejection(nodes, [...picked]), [nodes, picked])

  // כל שינוי בבחירה או בסיבה מבטל את התצוגה המקדימה והאישור, כדי שלא יבוצע משהו שלא נראה
  const touch = () => { setPreview(null); setConfirmed(false); setMsg('') }
  const toggle = (id: string) => { touch(); setPicked(p => { const s = new Set(p); if (!s.delete(id)) s.add(id); return s }) }
  const addMany = (ids: string[]) => { touch(); setPicked(p => new Set([...p, ...ids])) }

  async function post(body: object) {
    const r = await fetch('/api/admin/lineage/new-tree', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => null)
    return { ok: r.ok, j }
  }

  async function runPreview() {
    setBusy(true); setMsg('')
    const { ok, j } = await post({ action: 'bulk-preview', rootIds: [...picked] })
    setBusy(false)
    if (!ok) { setMsg(j?.error ?? 'לא הצלחתי לחשב'); return }
    setPreview(j.preview as Preview); setConfirmed(false)
  }

  async function runReject() {
    setBusy(true); setMsg('')
    const { ok, j } = await post({ action: 'bulk-reject', rootIds: [...picked], reason })
    setBusy(false)
    if (!ok) { setMsg(j?.error ?? 'הדחייה נכשלה, לא השתנה כלום'); return }
    setMsg(`נדחו ${fmt(j.nodes)} צמתים ב-${fmt(j.families)} משפחות, ו-${fmt(j.registrants)} נרשמים.`)
    setPicked(new Set()); setPreview(null); setConfirmed(false); setReason('')
    await load()
  }

  async function runUndo(b: Batch) {
    if (!window.confirm(`לבטל את הדחייה מ-${when(b.created_at)}? הצמתים והנרשמים יחזרו למצבם הקודם.`)) return
    setBusy(true); setMsg('')
    const { ok, j } = await post({ action: 'bulk-undo', batchId: b.id })
    setBusy(false)
    if (!ok) { setMsg(j?.error ?? 'הביטול נכשל'); return }
    setMsg(`הדחייה בוטלה: ${fmt(j.nodes)} צמתים ו-${fmt(j.registrants)} נרשמים חזרו.`)
    await load()
  }

  if (error) return <div className="nt"><style>{NEW_TREE_CSS}</style><div className="wrap"><Link className="back" href="/admin/lineage/new-tree">← חזרה לעץ הדורות החדש</Link><h1>דחייה מרוכזת</h1><p className="err" role="alert">{error}</p></div></div>
  if (!data) return <div className="nt"><style>{NEW_TREE_CSS}</style><div className="wrap"><h1>דחייה מרוכזת</h1><p className="lbl">טוען…</p></div></div>

  const canPreview = picked.size > 0 && reason.trim().length > 0
  const shown = rows.slice(0, SHOWN)

  return (
    <div className="nt">
      <style>{NEW_TREE_CSS}</style><style>{CSS}</style>
      <div className="wrap">
        <Link className="back" href="/admin/lineage/new-tree">← חזרה לעץ הדורות החדש</Link>
        <h1>דחייה מרוכזת של משפחות ודורות</h1>

        <div className="card bk-help">
          <b>איך זה עובד</b>
          <ol>
            <li><b>בוחרים</b> משפחות: מסמנים ברשימה, או מקלידים &quot;מ-X עד Y&quot; לפי מספרי השורות. אפשר לסנן לפי דור, שם וסטטוס.</li>
            <li><b>כותבים סיבה אחת</b> שתוצג לכל הנדחים כשייכנסו למערכת.</li>
            <li><b>בודקים מה יושפע</b>: כמה משפחות, דורות, צמתים ונרשמים. עדיין לא משתנה כלום.</li>
            <li><b>מאשרים ומבצעים</b>: הכול נדחה בבת אחת, וכל מי שתחת הנבחרים נדחה איתם. אם משהו נכשל, לא משתנה כלום.</li>
            <li>נרשמים שמקושרים לצומת שנדחה נשארים &quot;נדחה&quot; תמיד, גם אם נרשמו שוב. אפשר <b>לבטל</b> כל דחייה מהיומן למטה.</li>
          </ol>
        </div>

        <div className="grid">
          <section>
            <p className="lbl">1. בחירה · {fmt(rows.length)} שורות מתאימות · {fmt(picked.size)} נבחרו</p>
            <div className="bk-tools">
              <select aria-label="דור" value={filter.generation ?? ''} onChange={e => setFilter({ ...filter, generation: e.target.value === '' ? null : Number(e.target.value) })}>
                <option value="">כל הדורות</option>
                {generations.map(g => <option key={g} value={g}>דור {g}</option>)}
              </select>
              <select aria-label="סטטוס" value={filter.status} onChange={e => setFilter({ ...filter, status: e.target.value as RowFilter['status'] })}>
                <option value="all">כל הסטטוסים</option>
                <option value="pending">ממתין</option>
                <option value="verified">מאושר</option>
                <option value="rejected">נדחה</option>
              </select>
              <input aria-label="חיפוש לפי שם" placeholder="חיפוש לפי שם" value={filter.q} onChange={e => setFilter({ ...filter, q: e.target.value })} />
            </div>
            <div className="bk-tools">
              <button className="bk-btn" onClick={() => addMany(shown.map(r => r.id))}>סמן את המוצגות ({fmt(shown.length)})</button>
              <span>מ-</span><input className="sm" inputMode="numeric" aria-label="משורה" value={from} onChange={e => setFrom(e.target.value)} />
              <span>עד</span><input className="sm" inputMode="numeric" aria-label="עד שורה" value={to} onChange={e => setTo(e.target.value)} />
              <button className="bk-btn" disabled={!from || !to} onClick={() => addMany(rangeIds(rows, Number(from), Number(to)))}>סמן טווח</button>
              <button className="bk-btn" disabled={picked.size === 0} onClick={() => { touch(); setPicked(new Set()) }}>נקה בחירה</button>
            </div>
            <div className="bk-list" role="list">
              {shown.map((r, i) => (
                <label key={r.id} className={`bk-row${picked.has(r.id) ? ' on' : ''}`} role="listitem">
                  <input type="checkbox" checked={picked.has(r.id)} onChange={() => toggle(r.id)} />
                  <span className="ix num">{i + 1}</span>
                  <bdi>{r.name}</bdi>
                  <span><span className="gn">דור {r.generation}</span> · {statusLabel(r.status)}</span>
                </label>
              ))}
              {rows.length === 0 && <p className="lbl" style={{ padding: 16 }}>אין שורות שמתאימות לסינון.</p>}
            </div>
            {rows.length > SHOWN && <p className="lbl">מוצגות {fmt(SHOWN)} הראשונות מתוך {fmt(rows.length)}. צמצם בסינון או בחיפוש.</p>}
          </section>

          <aside className="card bk-side">
            <h2>2. סיבה ואישור</h2>
            <p className="lbl">נבחרו {fmt(picked.size)}; יידחו כ-{fmt(plan.ids.length)} צמתים ב-{fmt(plan.families)} משפחות (חישוב ראשוני, השרת מחשב סופי).</p>
            <textarea className="bk-reason" maxLength={500} aria-label="סיבת הדחייה" placeholder="סיבת הדחייה (חובה, תוצג לנדחים)" value={reason} onChange={e => { touch(); setReason(e.target.value) }} />
            <button className="bk-btn" disabled={!canPreview || busy} onClick={runPreview}>בדוק מה יושפע</button>
            {preview && (
              <>
                <ul className="bk-sum" aria-label="מה יושפע">
                  <li><span>משפחות</span><b className="num">{fmt(preview.families)}</b></li>
                  <li><span>דורות</span><b className="num">{fmt(preview.levels)}</b></li>
                  <li><span>צמתים בעץ</span><b className="num">{fmt(preview.nodes)}</b></li>
                  <li><span>נרשמים שיעברו ל&quot;נדחה&quot;</span><b className="num">{fmt(preview.registrants)}</b></li>
                  <li><span>מתוכם לפי מספר זהות בלבד</span><b className="num">{fmt(preview.registrantsByIdNumber)}</b></li>
                </ul>
                {preview.nodes === 0
                  ? <p className="bk-ok">כל הנבחרים כבר נדחו, אין מה לבצע.</p>
                  : <>
                    <label className="bk-confirm">
                      <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
                      <span>אני מאשר לדחות {fmt(preview.nodes)} צמתים ו-{fmt(preview.registrants)} נרשמים עם הסיבה שכתבתי</span>
                    </label>
                    <button className="bk-btn pri" disabled={!confirmed || busy} onClick={runReject}>דחה עכשיו</button>
                  </>}
              </>
            )}
            {msg && <p role="status" className="bk-ok">{msg}</p>}
          </aside>
        </div>

        <section className="card bk-log">
          <h2 style={{ margin: '0 0 8px' }}>יומן דחיות מרוכזות</h2>
          {data.rejectBatches.length === 0 && <p className="lbl">עדיין לא בוצעו דחיות מרוכזות.</p>}
          <ul>
            {data.rejectBatches.map(b => (
              <li key={b.id}>
                <div>
                  <b>{when(b.created_at)}</b> · {b.by} · {fmt(b.node_count)} צמתים, {fmt(b.reg_count)} נרשמים
                  <small>סיבה: {b.reason}</small>
                  {b.undone_at && <small>בוטלה ב-{when(b.undone_at)}</small>}
                </div>
                {!b.undone_at && <button className="bk-btn" disabled={busy} onClick={() => runUndo(b)}>בטל דחייה</button>}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
