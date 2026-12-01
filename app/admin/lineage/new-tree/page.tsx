'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Users } from 'lucide-react'
import { findSiblingDuplicates, type DupGroup } from '@/lib/lineageDupGroups'
import {
  descendantCount, isBlocked, planNewTreeApproval, shortName,
  type GenerationStat, type NewTreeNode,
} from '@/lib/lineageNewTree'
import { NEW_TREE_CSS } from './new-tree.css'

interface SlimNode { id: string; name: string; parent_id: string | null; generation: number; status: string; relation: string | null; rejection_reason?: string | null }
interface LogItem { batchId: string; selfId: string; selfName: string; count: number; at: string; by: string; undone: boolean; canUndo: boolean }
interface Payload { nodes: SlimNode[]; generations: GenerationStat[]; notDup: string[]; log: LogItem[] }

const KIDS_SHOWN = 12
const fmt = (n: number) => n.toLocaleString('en-US')

const STATUS: Record<string, { cls: string; label: string }> = {
  verified: { cls: 'st-ok', label: 'מאושר' },
  rejected: { cls: 'st-no', label: 'נדחה' },
}
const statusOf = (s: string | null) => STATUS[s ?? ''] ?? { cls: 'st-wait', label: 'ממתין לאישור' }

function when(iso: string) {
  const diff = Date.now() - Date.parse(iso)
  if (diff < 60_000) return 'עכשיו'
  return new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function Badges({ status, children, grand, dup }: { status: string | null; children: number; grand: number; dup: boolean }) {
  const st = statusOf(status)
  return (
    <span className="badges">
      <span className={`stb ${st.cls}`}>{st.label}</span>
      <span className="cnt" title={`${children} ילדים בדור הבא, ${grand} נכדים`}>
        <Users size={14} aria-hidden /><b className="num">{fmt(children)}</b> ילדים · <b className="num">{fmt(grand)}</b> נכדים
      </span>
      {dup && <span className="stb st-dup">כפילות</span>}
    </span>
  )
}

export default function NewTreePage() {
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState('')
  const [selId, setSelId] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [just, setJust] = useState<Set<string>>(new Set())
  const [rejecting, setRejecting] = useState(false)
  const [reason, setReason] = useState('')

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
  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])
  const kidsOf = useMemo(() => {
    const m = new Map<string, NewTreeNode[]>()
    for (const n of nodes) if (n.parent_id) m.set(n.parent_id, [...(m.get(n.parent_id) ?? []), n])
    return m
  }, [nodes])
  const notDup = useMemo(() => new Set(data?.notDup ?? []), [data])
  const rootId = useMemo(() => [...nodes].sort((a, b) => a.generation - b.generation).find(n => !n.parent_id)?.id ?? null, [nodes])

  const curId = selId && byId.has(selId) ? selId : rootId
  const cur = curId ? byId.get(curId) ?? null : null

  const path = useMemo(() => {
    const out: NewTreeNode[] = []
    const seen = new Set<string>()
    for (let n = cur; n && !seen.has(n.id); n = n.parent_id ? byId.get(n.parent_id) ?? null : null) { out.unshift(n); seen.add(n.id) }
    return out
  }, [cur, byId])

  const plan = useMemo(() => (cur ? planNewTreeApproval(nodes, cur.id, notDup) : null), [nodes, cur, notDup])
  const stepIds = useMemo(() => new Set(plan?.steps.map(s => s.id) ?? []), [plan])
  const kids = cur ? kidsOf.get(cur.id) ?? [] : []
  const genStat = useMemo(() => new Map((data?.generations ?? []).map(g => [g.generation, g])), [data])
  const descendants = useMemo(() => (cur ? descendantCount(nodes, cur.id) : 0), [nodes, cur])

  const counts = useCallback((id: string) => {
    const ch = kidsOf.get(id) ?? []
    return { children: ch.length, grand: ch.reduce((s, k) => s + (kidsOf.get(k.id)?.length ?? 0), 0) }
  }, [kidsOf])

  const dupGroups = useMemo(() => findSiblingDuplicates(nodes, notDup), [nodes, notDup])
  const dupOf = useMemo(() => {
    const m = new Map<string, DupGroup>()
    for (const g of dupGroups) for (const id of g.nodeIds) m.set(id, g)
    return m
  }, [dupGroups])
  const shownDups = useMemo(() => {
    const ids = new Set([...path.map(n => n.id), ...(cur ? (kidsOf.get(cur.id) ?? []).map(k => k.id) : [])])
    return dupGroups.filter(g => g.nodeIds.some(id => ids.has(id)))
  }, [dupGroups, path, cur, kidsOf])

  const hits = useMemo(() => {
    const s = q.trim()
    if (s.length < 2) return []
    return nodes.filter(n => n.name.includes(s)).slice(0, 8)
  }, [q, nodes])

  async function post(body: object, url = '/api/admin/lineage/new-tree') {
    setBusy(true); setActionError('')
    try {
      const r = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const j = await r.json().catch(() => null)
      if (!r.ok) { setActionError(j?.error ?? 'הפעולה נכשלה'); await load(); return null }
      return j as { ids?: string[] }
    } catch { setActionError('שגיאת רשת'); return null } finally { setBusy(false) }
  }

  async function approve() {
    if (!cur) return
    const j = await post({ action: 'approve', nodeId: cur.id })
    if (j) { setJust(new Set(j.ids ?? [])); await load() }
  }
  async function reject() {
    if (!cur || !reason.trim()) return
    const j = await post({ action: 'reject', nodeId: cur.id, reason })
    if (j) { setRejecting(false); setReason(''); setJust(new Set()); await load() }
  }
  async function mergeGroup(g: DupGroup) {
    const names = g.nodeIds.map(id => byId.get(id)?.name ?? '').join('\n')
    if (!window.confirm(`למזג ${g.nodeIds.length} כפילויות לצומת אחד בשם:\n${g.suggestedName}\n\nהילדים והנרשמים יעברו לצומת שנשאר.\n\n${names}`)) return
    const j = await post({
      keepId: g.keepId, mergeIds: g.nodeIds.filter(id => id !== g.keepId), finalName: g.suggestedName,
    }, '/api/admin/lineage/merge')
    if (j) await load()
  }
  async function undo(batchId: string) {
    const j = await post({ action: 'undo', batchId })
    if (j) { setJust(new Set()); await load() }
  }

  if (error) return <div className="nt"><style>{NEW_TREE_CSS}</style><div className="wrap"><Link className="back" href="/admin/lineage">← חזרה לעץ הדורות</Link><h1>עץ הדורות החדש</h1><p className="err" role="alert">{error}</p></div></div>
  if (!data || !cur || !plan) return <div className="nt"><style>{NEW_TREE_CSS}</style><div className="wrap"><h1>עץ הדורות החדש</h1><p className="lbl">טוען את העץ…</p></div></div>

  const approved = cur.status === 'verified'
  const blocked = isBlocked(plan)
  const ancestors = Math.max(plan.steps.length - 1, 0)
  const short = shortName(cur.name)
  const stays = path.filter(n => n.status === 'verified' && n.id !== cur.id)
  const justNow = just.has(cur.id)
  const pendingKids = kids.filter(k => k.status !== 'verified').length
  const lit = (n: NewTreeNode) => stepIds.has(n.id) || just.has(n.id)

  return (
    <div className="nt">
      <style>{NEW_TREE_CSS}</style>
      <div className="wrap">
        <Link className="back" href="/admin/lineage">← חזרה לעץ הדורות</Link>
        <Link className="back" style={{ marginInlineStart: 16 }} href="/admin/lineage/new-tree/bulk">דחייה מרוכזת של משפחות ←</Link>
        <h1>מאשרים אדם, והשרשרת שמעליו מתאשרת איתו</h1>

        <div className="card rule">
          <div className="up"><div className="ar">↑</div><div><b>האישור עולה למעלה</b><span>מאשרים אדם בדור 5, ואביו בדור 4, סבו בדור 3 וכל השרשרת עד החתם סופר מתאשרים איתו.</span></div></div>
          <div className="down"><div className="ar">↓</div><div><b>האישור לא יורד למטה</b><span>ילדיו ונכדיו נשארים ממתינים. אישור של סבא לא מאשר אף נכד. כל אחד מהם מאושר בנפרד.</span></div></div>
        </div>

        <div className="grid">
          <section className="card tree" aria-label="העץ לפי דורות">
            <div className="find">
              <input value={q} onChange={e => setQ(e.target.value)} placeholder="חיפוש אדם לפי שם" aria-label="חיפוש אדם לפי שם" />
              {hits.length > 0 && (
                <div className="hits">
                  {hits.map(h => (
                    <button key={h.id} onClick={() => { setSelId(h.id); setQ(''); setJust(new Set()); setActionError('') }}>
                      <span>{h.name}</span><small>דור {h.generation}</small>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <p className="lbl">כל שורה היא דור. בחר שם, והקו הירוק מראה מה יתאשר איתו.</p>

            {path.map((n, i) => {
              const g = genStat.get(n.generation)
              const isSel = n.id === cur.id
              return (
                <div key={n.id}>
                  {i > 0 && <div className="stem"><span /><i className={lit(n) ? 'on' : ''} /></div>}
                  <div className="trow">
                    <div className="g">דור {n.generation}<small>{g ? `${fmt(g.approved)}/${fmt(g.total)} בדור` : ''}</small></div>
                    <div className="tnodes">
                      <button
                        className={`node ${statusOf(n.status).cls}${stepIds.has(n.id) && !isSel ? ' up' : ''}${isSel ? ' sel' : ''}${just.has(n.id) ? ' just' : ''}`}
                        onClick={() => { setSelId(n.id); setJust(new Set()); setActionError('') }}
                      >
                        <span className="dot" />
                        <span><bdi>{n.name}</bdi>
                          {just.has(n.id) ? <small>✓ אושר עכשיו</small> : stepIds.has(n.id) && !isSel ? <small>↑ יאושר איתו</small> : null}
                          <Badges status={n.status} {...counts(n.id)} dup={dupOf.has(n.id)} />
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}

            {kids.length > 0 && (
              <>
                <div className="stem"><span /><i /></div>
                <div className="trow">
                  <div className="g">דור {cur.generation + 1}<small>{genStat.get(cur.generation + 1) ? `${fmt(genStat.get(cur.generation + 1)!.approved)}/${fmt(genStat.get(cur.generation + 1)!.total)} בדור` : ''}</small></div>
                  <div>
                    <div className="tnodes">
                      {kids.slice(0, KIDS_SHOWN).map(k => (
                        <button key={k.id} className={`node kid ${statusOf(k.status).cls}`}
                          onClick={() => { setSelId(k.id); setJust(new Set()); setActionError('') }}>
                          <span className="dot" />
                          <span><bdi>{k.name}</bdi><Badges status={k.status} {...counts(k.id)} dup={dupOf.has(k.id)} /></span>
                        </button>
                      ))}
                      {kids.length > KIDS_SHOWN && <span className="more">ועוד {fmt(kids.length - KIDS_SHOWN)}</span>}
                    </div>
                    <div className="kidnote"><b>לא משתנים:</b> הילדים נשארים ממתינים. כל אחד מהם מאושר בנפרד.</div>
                  </div>
                </div>
              </>
            )}
          </section>

          <div>
            <aside className="card act" aria-live="polite">
              <h2><bdi>{cur.name}</bdi></h2>
              <div className="gtag">דור {cur.generation} · <span className={`stb ${statusOf(cur.status).cls}`}>{statusOf(cur.status).label}</span></div>

              {shownDups.length > 0 && (
                <div className="dups" role="region" aria-label="כפילויות">
                  <b>כפילויות ({shownDups.length}) בשרשרת ובילדים</b>
                  {shownDups.map(g => (
                    <div key={g.key} className="dg">
                      <div>דור {g.generation}: {g.nodeIds.map((id, j) => (
                        <span key={id}>{j > 0 && ' · '}<bdi>{byId.get(id)?.name}</bdi></span>
                      ))}</div>
                      <button className="btn merge" disabled={busy} onClick={() => mergeGroup(g)}>מזג לצומת אחד</button>
                    </div>
                  ))}
                </div>
              )}

              {cur.status === 'rejected' && (
                <div className="block" role="status">
                  <b>נדחה</b>
                  {cur.rejection_reason ? <p>סיבת הדחייה: {cur.rejection_reason}</p> : <p>לא נרשמה סיבה.</p>}
                  <p>כל הצאצאים שמתחתיו נדחים, והנרשמים תחתיו נשארים נדחים ורואים את הסיבה בכניסה.</p>
                </div>
              )}

              {!approved && cur.status !== 'rejected' && (
                <>
                  <div className="lbl">מה יקרה כשתאשר</div>
                  {blocked && (
                    <div className="block" role="alert">
                      <b>יש בעיה בשרשרת. אי אפשר לאשר</b>
                      {plan.blocked.rejected.length > 0 && <p>צומת פסול בשרשרת: {plan.blocked.rejected.map(r => r.name).join(', ')}.</p>}
                      {plan.blocked.duplicates.map((d, i) => (
                        <p key={i}>כפילות פתוחה בדור {d.generation}: {d.nodes.map((x, j) => (
                          <span key={x.id}>{j > 0 && ' · '}<Link href={`/admin/lineage?focus=${x.id}`}>{shortName(x.name)}</Link></span>
                        ))}</p>
                      ))}
                      <p>מאחדים את הכפילות בכלי המיזוג הקיימים (טיפול ← כפילויות: merge-center ו-dup-review), ואז חוזרים לכאן.</p>
                    </div>
                  )}
                  <ul className="eff">
                    <li><span className="i iu">✓</span><span><b>{short} מתאשר</b>דור {cur.generation}</span></li>
                    {ancestors > 0 && (
                      <li><span className="i iu">↑</span><span>
                        <b>{ancestors === 1 ? 'אב אחד ממתין מתאשר איתו' : `${ancestors} אבות ממתינים מתאשרים איתו`}</b>
                        {plan.steps.slice(0, -1).map(s => <span key={s.id} style={{ display: 'block' }}>דור {s.generation} · <bdi>{shortName(s.name)}</bdi></span>)}
                      </span></li>
                    )}
                    <li><span className="i ik">=</span><span><b>מה שכבר מאושר נשאר</b>{stays.length ? stays.map(n => `דור ${n.generation}`).join(' · ') : '—'}</span></li>
                    <li><span className="i id">↓</span><span>
                      {descendants > 0
                        ? <><b>{fmt(descendants)} צאצאים לא משתנים</b>הם נשארים ממתינים. אישור לא יורד למטה.</>
                        : <b>אין לו צאצאים בעץ</b>}
                    </span></li>
                  </ul>
                  <button className="btn main" disabled={busy || blocked} onClick={approve}>
                    {busy ? 'מאשר…' : ancestors > 0 ? `אשר את ${short} ו-${ancestors} ${ancestors === 1 ? 'אביו' : 'אבותיו'}` : `אשר את ${short}`}
                  </button>
                </>
              )}

              {approved && (
                <>
                  <ul className="eff">
                    <li><span className="i iu">✓</span><span><b>{justNow ? 'אושר עכשיו' : 'כבר מאושר'}</b>{justNow ? 'יחד עם אבותיו.' : 'השרשרת שמעליו מאושרת.'}</span></li>
                    {pendingKids > 0 && <li><span className="i id">↓</span><span><b>{fmt(pendingKids)} מצאצאיו עדיין ממתינים</b>האישור שלו לא מאשר אותם. בחר כל אחד מהם ואשר בנפרד.</span></li>}
                  </ul>
                  <button className="btn main" disabled>מאושר</button>
                </>
              )}

              {cur.status !== 'rejected' && (
                rejecting ? (
                  <div className="rejbox">
                    <label htmlFor="rej-reason"><b>סיבת הדחייה (חובה)</b></label>
                    <textarea id="rej-reason" rows={3} maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
                    <p className="note">
                      הדחייה תחול על {short} ועל {fmt(descendants)} מצאצאיו, וכל מי שנרשם תחתיהם יישאר נדחה לתמיד,
                      גם אם יירשם שוב. הסיבה תוצג להם בכניסה.
                    </p>
                    <button className="btn reject" disabled={busy || !reason.trim()} onClick={reject}>
                      {busy ? 'דוחה…' : `דחה את ${short} ואת כל צאצאיו`}
                    </button>
                    <button className="btn" disabled={busy} onClick={() => { setRejecting(false); setReason('') }}>ביטול</button>
                  </div>
                ) : (
                  <button className="btn reject" disabled={busy} onClick={() => setRejecting(true)}>דחה דור זה…</button>
                )
              )}

              {actionError && <p className="err" role="alert">{actionError}</p>}
              <p className="note">נרשם ביומן מי אישר, מתי ומה בדיוק. ביטול תוך 5 דקות, אחר כך רק שלמה.</p>

              <div className="log">
                <b>יומן</b>
                {data.log.length === 0 && <div>עוד לא אושר דבר בשרשרת הזו.</div>}
                {data.log.map(l => (
                  <div key={l.batchId} className={l.undone ? 'gone' : ''}>
                    {l.by} אישר את <bdi>{shortName(l.selfName)}</bdi>{l.count > 1 ? ` ועוד ${l.count - 1} ${l.count - 1 === 1 ? 'אב' : 'אבות'}` : ''} · {when(l.at)}
                    {l.undone && ' · בוטל'}
                    {l.canUndo && <> · <u role="button" tabIndex={0} onClick={() => !busy && undo(l.batchId)} onKeyDown={e => { if (e.key === 'Enter' && !busy) undo(l.batchId) }}>בטל</u></>}
                  </div>
                ))}
              </div>
            </aside>

            <section className="card ladder" style={{ marginTop: 'var(--s5)' }} aria-label="סולם הדורות">
              <div className="lbl">כל העץ, דור אחרי דור · מאושרים מתוך כלל הנפשות</div>
              {data.generations.map(g => {
                const pct = Math.max((g.approved / g.total) * 100, g.approved ? 1.5 : 0)
                const hit = plan.steps.some(s => s.generation === g.generation)
                return (
                  <div key={g.generation} className={`lad${hit ? ' hit' : ''}`}>
                    <span className="g">דור {g.generation}</span>
                    <div className="bar"><i style={{ width: `${pct}%` }} /></div>
                    <span className="n num"><b>{fmt(g.approved)}</b> / {fmt(g.total)}</span>
                  </div>
                )
              })}
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}
