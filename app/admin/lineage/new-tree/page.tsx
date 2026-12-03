'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Users } from 'lucide-react'
import { findSiblingDuplicates, type DupGroup } from '@/lib/lineageDupGroups'
import {
  descendantCount, planNewTreePending, shortName,
  type GenerationStat, type NewTreeNode,
} from '@/lib/lineageNewTree'
import { planSmartApproval, selectedMerges } from '@/lib/lineageSmartApprove'
import { SmartMergeList } from '@/components/lineage/SmartMergeList'
import { clusterSimilarKids, sortKey as kidSortKey } from '@/lib/lineageKidClusters'
import { NEW_TREE_CSS } from './new-tree.css'

interface SlimNode { id: string; name: string; parent_id: string | null; generation: number; status: string; relation: string | null; rejection_reason?: string | null }
interface LogItem { batchId: string; selfId: string; selfName: string; count: number; at: string; by: string; undone: boolean; canUndo: boolean; merged?: number }
interface Cand { id: string; name: string; tier: 'green' | 'yellow'; reason: string; wroteParent: string; wroteSelf: string; below: number }
interface Payload { nodes: SlimNode[]; generations: GenerationStat[]; notDup: string[]; log: LogItem[]; isAdmin?: boolean }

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
  // 🔗 הצעות איחוד (רמות B–D) שהמנהל סימן — מתאפס בכל בחירת אדם אחר.
  const [accept, setAccept] = useState<Set<string>>(new Set())
  const pick = (id: string) => { setSelId(id); setJust(new Set()); setActionError(''); setAccept(new Set()); setMarked(new Set()); setAdding(a => (a && a.parentId === id ? a : null)) }
  // 🔗 (03.12) מיזוג ידני בין ילדים: סימון בלחיצה על שורה / קליק ימני, ואז חלון מיזוג.
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const [mergeDlg, setMergeDlg] = useState<{ ids: string[]; keepId: string; name: string } | null>(null)
  const toggleMark = (id: string) => setMarked(prev => { const nx = new Set(prev); if (nx.has(id)) nx.delete(id); else nx.add(id); return nx })
  // ➕ הוספת דור מתחת לדור מאושר.
  const [adding, setAdding] = useState<{ parentId: string; name: string; relation: 'בן' | 'חתן'; existing?: { id: string; name: string } } | null>(null)
  // 🔍 "מי כתב את השם הזה?" — משפחות לחיבור לדור הנבחר.
  const [cands, setCands] = useState<{ forId: string; list: Cand[]; sel: Set<string>; loading: boolean; progress: string } | null>(null)
  // 🖱️ קליק ימני על דור: אשר / דחה / החזר לממתין.
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const openMenu = (e: React.MouseEvent, id: string) => { e.preventDefault(); setMenu({ id, x: e.clientX, y: e.clientY }) }
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', esc) }
  }, [menu])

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

  // 🔴 אותה planSmartApproval שהשרת מריץ: מה יתאחד ומה יתאשר.
  const plan = useMemo(() => (cur ? planSmartApproval(nodes, cur.id, notDup, { accept, isAdmin: !!data?.isAdmin }) : null), [nodes, cur, notDup, accept, data])
  const stepIds = useMemo(() => new Set(plan?.steps.map(s => s.id) ?? []), [plan])
  const kids = useMemo(() => (cur ? kidsOf.get(cur.id) ?? [] : []), [cur, kidsOf])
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
  // כפילויות בין הילדים מוצגות ברשימת הילדים עצמה (kidClusters) — כאן רק אלה שבשרשרת.
  const shownDups = useMemo(() => {
    const ids = new Set(path.map(n => n.id))
    const onChain = new Set(plan?.merges.map(m => m.key) ?? [])
    return dupGroups.filter(g => g.nodeIds.some(id => ids.has(id)) && !onChain.has(g.key) && g.parentId !== cur?.id)
  }, [dupGroups, path, cur, plan])

  // 🔗 ילדים שנראים כמו אותו אדם (גם בכתיב שונה), ואחריהם השאר לפי שם.
  const kidClusters = useMemo(() => (cur
    ? clusterSimilarKids(kids, cur.name, notDup, dupGroups.filter(g => g.parentId === cur.id).map(g => g.nodeIds))
    : []), [cur, kids, notDup, dupGroups])
  const kidRest = useMemo(() => {
    const inCluster = new Set(kidClusters.flatMap(c => c.ids))
    const pName = cur?.name ?? ''
    return kids.filter(k => !inCluster.has(k.id))
      .sort((a, b) => kidSortKey(a.name, pName).localeCompare(kidSortKey(b.name, pName), 'he'))
  }, [kids, kidClusters, cur])
  const clusterOf = useCallback((id: string) => kidClusters.find(c => c.ids.includes(id)) ?? null, [kidClusters])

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

  async function approve(nodeId = cur?.id, acceptList: string[] = [...accept]) {
    if (!nodeId) return
    const j = await post({ action: 'approve', nodeId, acceptMerges: acceptList }) as { ids?: string[]; selfId?: string } | null
    if (j) {
      // אחרי איחוד האדם יכול לשבת ברשומה אחרת (השורד) — עוברים אליה.
      if (j.selfId) setSelId(j.selfId)
      setAccept(new Set()); setJust(new Set(j.ids ?? [])); await load()
    }
  }
  async function reject() {
    if (!cur || !reason.trim()) return
    const j = await post({ action: 'reject', nodeId: cur.id, reason })
    if (j) { setRejecting(false); setReason(''); setJust(new Set()); await load() }
  }
  // השורד כברירת מחדל: מאושר > ממתין > נדחה, ואז מי שיש לו יותר צאצאים.
  function openMerge(ids: string[]) {
    const rank = (id: string) => {
      const st = byId.get(id)?.status
      const c = counts(id)
      return [st === 'verified' ? 2 : st === 'rejected' ? 0 : 1, c.children + c.grand]
    }
    const keepId = [...ids].sort((a, b) => { const ra = rank(a), rb = rank(b); return rb[0] - ra[0] || rb[1] - ra[1] })[0]
    setMenu(null)
    setMergeDlg({ ids, keepId, name: byId.get(keepId)?.name ?? '' })
  }
  async function doMerge() {
    if (!mergeDlg || mergeDlg.name.trim().length < 2) return
    const { ids, keepId, name } = mergeDlg
    // אחים באותו דור — אין מה למזג כלפי מעלה (ההורה משותף).
    const j = await post({ keepId, mergeIds: ids.filter(x => x !== keepId), finalName: name.trim(), cascadeUp: false }, '/api/admin/lineage/merge')
    if (j) { setMergeDlg(null); setMarked(new Set()); await load() }
  }
  async function notSame(ids: string[]) {
    const j = await post({ action: 'not-dup', nodeIds: ids })
    if (j) { setMarked(new Set()); await load() }
  }

  async function loadCands(id: string) {
    setCands({ forId: id, list: [], sel: new Set(), loading: true, progress: '' })
    const j = await post({ action: 'candidates', nodeId: id }) as { candidates?: Cand[] } | null
    const list = j?.candidates ?? []
    setCands({ forId: id, list, sel: new Set(list.filter(c => c.tier === 'green').map(c => c.id)), loading: false, progress: '' })
  }
  async function connectCands() {
    if (!cands || !cur || cands.forId !== cur.id || !cands.sel.size) return
    const ids = [...cands.sel]
    setBusy(true); setActionError('')
    let ok = 0
    const failed: string[] = []
    for (let i = 0; i < ids.length; i++) {
      setCands(c => (c ? { ...c, progress: `מחבר ${i + 1} מתוך ${ids.length}…` } : c))
      try {
        // אותו שיוך של הכרטסת: הדורות 1..N מהעץ, והדורות שהמשפחה כתבה מתחת נשמרים ומתחברים תחתיו.
        const r = await fetch('/api/admin/lineage/assign', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ beneficiaryId: ids[i], nodeId: cur.id, atGeneration: cur.generation }),
        })
        if (r.ok) ok++; else failed.push(cands.list.find(c => c.id === ids[i])?.name ?? ids[i])
      } catch { failed.push(cands.list.find(c => c.id === ids[i])?.name ?? ids[i]) }
    }
    setBusy(false)
    if (failed.length) setActionError(`לא חוברו: ${failed.join(', ')}`)
    await load()
    await loadCands(cur.id)
    setCands(c => (c ? { ...c, progress: `✓ חוברו ${ok} משפחות` } : c))
  }
  async function saveChild() {
    if (!adding || adding.name.trim().length < 2) return
    const r = await fetch('/api/admin/lineage/new-tree', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add-child', parentId: adding.parentId, name: adding.name, relation: adding.relation }),
    }).catch(() => null)
    const j = await r?.json().catch(() => null)
    if (!r || !r.ok) {
      if (j?.existing) { setAdding(a => (a ? { ...a, existing: j.existing } : a)); return }
      setActionError(j?.error ?? 'ההוספה נכשלה'); return
    }
    setAdding(null)
    await load()
    pick(j.id)
    await loadCands(j.id)
  }

  // ── פעולות התפריט ──
  async function menuApprove(id: string) {
    const n = byId.get(id)
    if (!n) return
    const p = planSmartApproval(nodes, id, notDup, { isAdmin: !!data?.isAdmin })
    if (p.rejected.length) { pick(id); setActionError(`יש בשרשרת דור שנדחה: ${p.rejected.map(r => r.name).join(', ')}`); return }
    const auto = p.merges.filter(m => m.selected).length
    const offers = p.merges.filter(m => !m.selected).length
    const lines = [
      `לאשר את ${n.name}?`,
      p.steps.length > 1 ? `יאושרו איתו ${p.steps.length - 1} דורות ממתינים מעליו.` : '',
      auto ? `יתאחדו ${auto} כפילויות בשרשרת.` : '',
      offers ? `יש עוד ${offers} הצעות איחוד שלא יבוצעו. לסימון שלהן: לחיצה רגילה על הדור.` : '',
    ].filter(Boolean)
    if (!window.confirm(lines.join('\n'))) return
    pick(id)
    await approve(id, [])
  }
  function menuReject(id: string) {
    pick(id); setReason(''); setRejecting(true)
  }
  async function menuPending(id: string) {
    const n = byId.get(id)
    if (!n) return
    const ids = planNewTreePending(nodes, id)
    if (!ids.length) return
    const below = ids.length - (ids.includes(id) ? 1 : 0)
    const msg = n.status === 'rejected'
      ? `להחזיר את ${n.name} לממתין?\nהדחייה מתבטלת${below ? ` גם ל-${below} דורות שנדחו איתו` : ''}, ומי שנפסל בגללה חוזר לממתין.`
      : `להחזיר את ${n.name} לממתין?${below ? `\nגם ${below} מאושרים שמתחתיו יחזרו לממתין (אין מאושר מתחת לממתין).` : ''}`
    if (!window.confirm(msg)) return
    pick(id)
    const j = await post({ action: 'pending', nodeId: id }) as { keptProtected?: number } | null
    if (j) { await load(); if (j.keptProtected) setActionError(`${j.keptProtected} דורות מהקובץ המאושר נשארו מאושרים`) }
  }

  async function undo(batchId: string) {
    const j = await post({ action: 'undo', batchId })
    if (j) { setJust(new Set()); await load() }
  }

  if (error) return <div className="nt"><style>{NEW_TREE_CSS}</style><div className="wrap"><Link className="back" href="/admin/lineage">← חזרה לעץ הדורות</Link><h1>עץ הדורות החדש</h1><p className="err" role="alert">{error}</p></div></div>
  if (!data || !cur || !plan) return <div className="nt"><style>{NEW_TREE_CSS}</style><div className="wrap"><h1>עץ הדורות החדש</h1><p className="lbl">טוען את העץ…</p></div></div>

  const approved = cur.status === 'verified'
  const blocked = plan.rejected.length > 0
  const doMerges = selectedMerges(plan)
  const mergeWord = doMerges.length ? ` ואחד ${doMerges.length === 1 ? 'כפילות' : `${doMerges.length} כפילויות`}` : ''
  const ancestors = Math.max(plan.steps.length - 1, 0)
  const short = shortName(cur.name)
  const stays = path.filter(n => n.status === 'verified' && n.id !== cur.id)
  const justNow = just.has(cur.id)
  const pendingKids = kids.filter(k => k.status !== 'verified').length
  const lit = (n: NewTreeNode) => stepIds.has(n.id) || just.has(n.id)

  // שורת ילד: לחיצה מסמנת למיזוג, "פתח" עובר אליו, קליק ימני — התפריט.
  const kidRow = (k: NewTreeNode) => (
    <div key={k.id} className={`krow ${statusOf(k.status).cls}${marked.has(k.id) ? ' on' : ''}`}
      role="checkbox" aria-checked={marked.has(k.id)} tabIndex={0}
      onClick={() => !busy && toggleMark(k.id)}
      onKeyDown={e => { if ((e.key === ' ' || e.key === 'Enter') && !busy) { e.preventDefault(); toggleMark(k.id) } }}
      onContextMenu={e => openMenu(e, k.id)}>
      <span className="kchk" aria-hidden>{marked.has(k.id) ? '✓' : ''}</span>
      <span className="kmain">
        <bdi className="kname">{k.name}</bdi>
        <Badges status={k.status} {...counts(k.id)} dup={false} />
      </span>
      <button className="kopen" onClick={e => { e.stopPropagation(); pick(k.id) }}>פתח ←</button>
    </div>
  )

  return (
    <div className="nt">
      <style>{NEW_TREE_CSS}</style>
      <div className="wrap">
        <Link className="back" href="/admin/lineage">← חזרה לעץ הדורות</Link>
        <Link className="back" style={{ marginInlineStart: 16 }} href="/admin/lineage/new-tree/bulk">דחייה מרוכזת של משפחות ←</Link>
        <h1>מאשרים אדם, והשרשרת שמעליו מתאשרת איתו</h1>
        <p className="lbl">טיפ: קליק ימני על כל דור פותח תפריט: אשר, דחה, החזר לממתין.</p>

        {menu && (() => {
          const n = byId.get(menu.id)
          if (!n) return null
          const p = planSmartApproval(nodes, n.id, notDup, { isAdmin: !!data?.isAdmin })
          const canApprove = n.status !== 'rejected' && (p.steps.length > 0 || p.merges.some(m => m.selected))
          const canPending = planNewTreePending(nodes, n.id).length > 0
          const x = Math.min(menu.x, window.innerWidth - 240)
          const y = Math.max(8, Math.min(menu.y, window.innerHeight - (n.parent_id === cur.id ? 380 : 260)))
          return (
            <div className="ctx" role="menu" style={{ left: x, top: y }} onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}>
              <div className="ctx-h"><bdi>{shortName(n.name)}</bdi><small>דור {n.generation} · {statusOf(n.status).label}</small></div>
              <button role="menuitem" className="ok" disabled={busy || !canApprove} onClick={() => { setMenu(null); void menuApprove(n.id) }}>✓ אשר{p.steps.length > 1 ? ` (ו-${p.steps.length - 1} אבות)` : ''}</button>
              <button role="menuitem" className="no" disabled={busy || n.status === 'rejected'} onClick={() => { setMenu(null); menuReject(n.id) }}>✕ דחה, וכל מי שתחתיו נפסל</button>
              <button role="menuitem" className="add" disabled={busy || n.status !== 'verified' || n.generation + 1 <= 5}
                title={n.generation + 1 <= 5 ? 'דורות 2–5 נקבעים בקובץ המאושר' : undefined}
                onClick={() => { setMenu(null); pick(n.id); setAdding({ parentId: n.id, name: '', relation: 'בן' }) }}>➕ הוסף דור מתחתיו</button>
              <button role="menuitem" className="find" disabled={busy || !n.parent_id}
                onClick={() => { setMenu(null); pick(n.id); void loadCands(n.id) }}>🔍 מי כתב את השם הזה?</button>
              <button role="menuitem" className="wait" disabled={busy || !canPending} onClick={() => { setMenu(null); void menuPending(n.id) }}>⏳ החזר לממתין</button>
              {n.parent_id === cur.id && (() => {
                const cl = clusterOf(n.id)
                const withMe = new Set([...marked, n.id])
                return (
                  <>
                    <div className="ctx-sep" />
                    <button role="menuitem" className="mrg" disabled={busy} onClick={() => { setMenu(null); toggleMark(n.id) }}>
                      {marked.has(n.id) ? '☐ בטל סימון למיזוג' : '☑ סמן למיזוג'}
                    </button>
                    {withMe.size >= 2 && (
                      <button role="menuitem" className="mrg" disabled={busy} onClick={() => openMerge([...withMe])}>🔗 מזג את המסומנים ({withMe.size})</button>
                    )}
                    {cl && (
                      <button role="menuitem" className="mrg" disabled={busy} onClick={() => openMerge(cl.ids)}>🔗 מזג עם הדומים לו ({cl.ids.length})</button>
                    )}
                  </>
                )
              })()}
            </div>
          )
        })()}

        {mergeDlg && (() => {
          const rows = mergeDlg.ids.map(id => byId.get(id)).filter((k): k is NewTreeNode => !!k)
          const keep = byId.get(mergeDlg.keepId)
          const moving = rows.filter(r => r.id !== mergeDlg.keepId).reduce((s, r) => s + counts(r.id).children, 0)
          return (
            <div className="mdl-bg" onClick={() => !busy && setMergeDlg(null)}
              onKeyDown={e => { if (e.key === 'Escape' && !busy) setMergeDlg(null) }}>
              <div className="mdl" role="dialog" aria-modal="true" aria-labelledby="mdl-t" onClick={e => e.stopPropagation()}>
                <h3 id="mdl-t">מיזוג {rows.length} רשומות לאדם אחד</h3>
                <p className="note" style={{ marginTop: 0 }}>בחר איזו רשומה נשארת. הילדים והמשפחות של כל השאר עוברים אליה.</p>
                <div className="mdl-list">
                  {rows.map(r => (
                    <label key={r.id} className={`mdl-row${r.id === mergeDlg.keepId ? ' on' : ''}`}>
                      <input type="radio" name="keep" checked={r.id === mergeDlg.keepId} disabled={busy}
                        onChange={() => setMergeDlg({ ...mergeDlg, keepId: r.id, name: r.name })} />
                      <span>
                        <bdi>{r.name}</bdi>
                        <Badges status={r.status} {...counts(r.id)} dup={false} />
                      </span>
                      {rows.length > 2 && (
                        <button type="button" className="mdl-rm" disabled={busy} title="הוצא מהמיזוג" aria-label={`הוצא מהמיזוג: ${r.name}`}
                          onClick={e => {
                            e.preventDefault()
                            const ids = mergeDlg.ids.filter(x => x !== r.id)
                            const keepId = mergeDlg.keepId === r.id ? ids[0] : mergeDlg.keepId
                            setMarked(prev => { const nx = new Set(prev); nx.delete(r.id); return nx })
                            setMergeDlg({ ids, keepId, name: keepId === mergeDlg.keepId ? mergeDlg.name : byId.get(keepId)?.name ?? '' })
                          }}>✕</button>
                      )}
                    </label>
                  ))}
                </div>
                <label className="mdl-name">
                  <b>השם שיישאר</b>
                  <input value={mergeDlg.name} maxLength={200} disabled={busy}
                    onChange={e => setMergeDlg({ ...mergeDlg, name: e.target.value })}
                    onKeyDown={e => { if (e.key === 'Enter') void doMerge() }} />
                </label>
                {keep?.status === 'rejected' && (
                  <p className="warn">⚠️ הרשומה שנשארת נדחתה, וכל מה שיתמזג אליה יהיה נדחה. בדרך כלל עדיף להשאיר רשומה ממתינה או מאושרת.</p>
                )}
                <p className="note">{moving > 0 ? `${fmt(moving)} ילדים יעברו אל הרשומה שנשארת. ` : ''}ילדים זהים יתאחדו גם הם.</p>
                <div className="mdl-a">
                  <button className="btn main" autoFocus disabled={busy || mergeDlg.name.trim().length < 2} onClick={() => void doMerge()}>
                    {busy ? 'ממזג…' : `מזג ${rows.length} לאחד`}
                  </button>
                  <button className="btn" disabled={busy} onClick={() => setMergeDlg(null)}>ביטול</button>
                </div>
                {actionError && <p className="err" role="alert">{actionError}</p>}
              </div>
            </div>
          )
        })()}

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
                    <button key={h.id} onClick={() => { pick(h.id); setQ('') }}>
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
                        onClick={() => pick(n.id)} onContextMenu={e => openMenu(e, n.id)}
                      >
                        <span className="dot" />
                        <span><bdi>{n.name}</bdi>
                          {just.has(n.id) ? <small>✓ אושר עכשיו</small> : plan.mergedInto[n.id] ? <small>🔗 יתאחד עם הרשומה הכפולה</small> : stepIds.has(n.id) && !isSel ? <small>↑ יאושר איתו</small> : null}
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
                  <div className="kids">
                    <div className="kids-h">
                      <b>ילדי <bdi>{short}</bdi> · {fmt(kids.length)}</b>
                      <span>לחיצה על שורה מסמנת למיזוג · ״פתח״ עובר אליו · קליק ימני לתפריט</span>
                    </div>

                    {kidClusters.map(cl => (
                      <div key={cl.key} className="kclu" role="group" aria-label="נראה כמו אותו אדם">
                        <div className="kclu-h">
                          <b>🔗 נראה כמו אותו אדם · {cl.ids.length} רשומות</b>
                          <span className="kclu-a">
                            {/* לחיצה צובעת את כולם כמסומנים; מוסיפים/מורידים בלחיצה על שורה, וממזגים מהסרגל. */}
                            <button className="kbtn main" disabled={busy} onClick={() => setMarked(new Set(cl.ids))}>סמן את {cl.ids.length} למיזוג</button>
                            <button className="kbtn" disabled={busy} onClick={() => void notSame(cl.ids)}>לא אותו אדם</button>
                          </span>
                        </div>
                        {cl.ids.map(id => byId.get(id)).filter((k): k is NewTreeNode => !!k).map(k => kidRow(k))}
                      </div>
                    ))}

                    {kidRest.length > 0 && (
                      <div className="krest">
                        {kidClusters.length > 0 && <div className="krest-h">שאר הילדים · לפי שם</div>}
                        {kidRest.map(k => kidRow(k))}
                      </div>
                    )}

                    {marked.size > 0 && (
                      <div className="kbar" role="status">
                        <b>{marked.size} מסומנים</b>
                        <button className="kbtn main" disabled={busy || marked.size < 2} onClick={() => openMerge([...marked])}>
                          {marked.size < 2 ? 'סמן עוד אחד כדי למזג' : `מזג ${marked.size} לאחד`}
                        </button>
                        {marked.size >= 2 && <button className="kbtn" disabled={busy} onClick={() => void notSame([...marked])}>לא אותו אדם</button>}
                        <button className="kbtn" onClick={() => setMarked(new Set())}>נקה</button>
                      </div>
                    )}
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

              {adding && adding.parentId === cur.id && (
                <div className="addbox" role="region" aria-label="הוספת דור">
                  <b>➕ דור חדש מתחת ל<bdi>{short}</bdi> · דור {cur.generation + 1}</b>
                  <input autoFocus value={adding.name} placeholder="השם המלא, למשל: רבי משה ומרת שרה כהן" maxLength={150}
                    onChange={e => setAdding({ ...adding, name: e.target.value, existing: undefined })}
                    onKeyDown={e => { if (e.key === 'Enter') void saveChild() }} />
                  <div className="rel">
                    {(['בן', 'חתן'] as const).map(r => (
                      <button key={r} className={adding.relation === r ? 'on' : ''} onClick={() => setAdding({ ...adding, relation: r })}>{r}</button>
                    ))}
                  </div>
                  {adding.existing && (
                    <p className="warn">כבר קיים תחתיו: <bdi>{adding.existing.name}</bdi>.{' '}
                      <u role="button" tabIndex={0} onClick={() => { const id = adding.existing!.id; setAdding(null); pick(id) }}>עבור אליו</u> ואשר אותו, כך לא נוצר כפיל.</p>
                  )}
                  <p className="note">הדור נוסף כמאושר. מיד אחר כך יוצגו המשפחות שכתבו את השם הזה בשרשרת שלהן.</p>
                  <button className="btn main" disabled={busy || adding.name.trim().length < 2} onClick={() => void saveChild()}>הוסף ומצא משפחות</button>
                  <button className="btn" onClick={() => setAdding(null)}>ביטול</button>
                </div>
              )}

              {cands && cands.forId === cur.id && (
                <div className="cands" role="region" aria-label="משפחות שכתבו את השם">
                  <b>🔍 משפחות שכתבו את <bdi>{short}</bdi> בדור {cur.generation}</b>
                  {cands.loading ? <p className="note">מחפש בכל המשפחות…</p>
                    : cands.list.length === 0 ? <p className="note">לא נמצאו משפחות שכתבו את השם הזה תחת <bdi>{shortName(byId.get(cur.parent_id ?? '')?.name ?? '')}</bdi> ועדיין לא מחוברות.</p>
                    : (
                      <>
                        <ul>
                          {cands.list.map(c => (
                            <li key={c.id} className={c.tier}>
                              <label>
                                <input type="checkbox" checked={cands.sel.has(c.id)} disabled={busy}
                                  onChange={() => setCands(x => { if (!x) return x; const sel = new Set(x.sel); if (sel.has(c.id)) sel.delete(c.id); else sel.add(c.id); return { ...x, sel } })} />
                                <span>
                                  <a href={`/admin/beneficiaries/${c.id}`} target="_blank" rel="noreferrer"><bdi>{c.name}</bdi></a>
                                  <small>{c.tier === 'green' ? '🟢 ' : '🟡 '}{c.reason}</small>
                                  <small>כתבו: <bdi>{c.wroteParent}</bdi> ← <bdi>{c.wroteSelf}</bdi>{c.below > 0 ? ` · ועוד ${c.below} דורות מתחת` : ''}</small>
                                </span>
                              </label>
                            </li>
                          ))}
                        </ul>
                        {cur.status !== 'verified' && <p className="warn">הדור הזה עדיין ממתין. אפשר לחבר, אבל כדאי לאשר אותו קודם.</p>}
                        <button className="btn main" disabled={busy || !cands.sel.size} onClick={() => void connectCands()}>
                          {busy ? cands.progress || 'מחבר…' : `חבר ${cands.sel.size} משפחות ל${short}`}
                        </button>
                      </>
                    )}
                  {!busy && cands.progress && <p className="note">{cands.progress}</p>}
                  <button className="btn" onClick={() => setCands(null)}>סגור</button>
                </div>
              )}

              {shownDups.length > 0 && (
                <div className="dups" role="region" aria-label="כפילויות">
                  <b>כפילויות ({shownDups.length}) בילדים</b>
                  {shownDups.map(g => (
                    <div key={g.key} className="dg">
                      <div>דור {g.generation}: {g.nodeIds.map((id, j) => (
                        <span key={id}>{j > 0 && ' · '}<bdi>{byId.get(id)?.name}</bdi></span>
                      ))}</div>
                      <button className="btn merge" disabled={busy} onClick={() => openMerge(g.nodeIds)}>מזג לצומת אחד…</button>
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
                      <p>צומת פסול בשרשרת: {plan.rejected.map(r => r.name).join(', ')}.</p>
                      <p>מבטלים קודם את הדחייה של הדור הזה, ואז חוזרים לכאן.</p>
                    </div>
                  )}
                  <SmartMergeList merges={plan.merges} accept={accept} disabled={busy}
                    onToggle={k => setAccept(prev => { const nx = new Set(prev); if (nx.has(k)) nx.delete(k); else nx.add(k); return nx })} />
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
                  <button className="btn main" disabled={busy || blocked} onClick={() => approve()}>
                    {busy ? 'מאשר…' : (ancestors > 0 ? `אשר את ${short} ו-${ancestors} ${ancestors === 1 ? 'אביו' : 'אבותיו'}` : `אשר את ${short}`) + mergeWord}
                  </button>
                </>
              )}

              {approved && (
                <>
                  <ul className="eff">
                    <li><span className="i iu">✓</span><span><b>{justNow ? 'אושר עכשיו' : 'כבר מאושר'}</b>{justNow ? 'יחד עם אבותיו.' : 'השרשרת שמעליו מאושרת.'}</span></li>
                    {pendingKids > 0 && <li><span className="i id">↓</span><span><b>{fmt(pendingKids)} מצאצאיו עדיין ממתינים</b>האישור שלו לא מאשר אותם. בחר כל אחד מהם ואשר בנפרד.</span></li>}
                  </ul>
                  {doMerges.length > 0 ? (
                    <>
                      <SmartMergeList merges={plan.merges} accept={accept} disabled={busy}
                        onToggle={k => setAccept(prev => { const nx = new Set(prev); if (nx.has(k)) nx.delete(k); else nx.add(k); return nx })} />
                      <button className="btn main" disabled={busy} onClick={() => approve()}>{busy ? 'מאחד…' : `אחד ${doMerges.length === 1 ? 'את הכפילות' : `${doMerges.length} כפילויות`} בשרשרת`}</button>
                    </>
                  ) : <button className="btn main" disabled>מאושר</button>}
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
                    {l.by} אישר את <bdi>{shortName(l.selfName)}</bdi>{l.count > 1 ? ` ועוד ${l.count - 1} ${l.count - 1 === 1 ? 'אב' : 'אבות'}` : ''}{(l.merged ?? 0) > 0 ? ` · איחד ${l.merged} ${l.merged === 1 ? 'כפילות' : 'כפילויות'}` : ''} · {when(l.at)}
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
