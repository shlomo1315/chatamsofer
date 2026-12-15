'use client'

// ─────────────────────────────────────────────────────────────────────────────
// עץ הדורות — כיוון א "תיק אדם" מהמוקאפ שאושר (docs/mockups/mockup-lineage-tree-v2.html, 03.12).
// אדם אחד בפוקוס, השרשרת מעליו בשורה אחת, הצעות המיזוג למעלה ורשימת ילדים נקייה מתחת.
// לחיצה על דור בסרגל פותחת את כל הדור מקובץ לפי אב (כיוון ג כתצוגת "כל הדור").
//
// הלוגיקה היא של המערכת: האישור החכם (lib/lineageSmartApprove), הצעות המיזוג לפי
// דמיון שם (lib/lineageKidClusters), המיזוג (api/admin/lineage/merge) והביטול.
// ─────────────────────────────────────────────────────────────────────────────

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { findSiblingDuplicates } from '@/lib/lineageDupGroups'
import {
  descendantCount, planNewTreePending, shortName,
  type GenerationStat, type NewTreeNode,
} from '@/lib/lineageNewTree'
import { planSmartApproval, selectedMerges } from '@/lib/lineageSmartApprove'
import { SmartMergeList } from '@/components/lineage/SmartMergeList'
import { ApproveLineageDialog, approveSummary, type ApproveResult } from '@/components/lineage/ApproveLineageDialog'
import {
  cleanNameSuggestions, clusterSimilarKids, describeCluster, nameMatcher, nameSimilarity, nameSkeleton,
  sortKey as kidSortKey,
} from '@/lib/lineageKidClusters'
import { mergedStatus } from '@/lib/lineageMergeStatus'
import { NEW_TREE_CSS } from './new-tree.css'
import SelfDuplicatesPanel from '../SelfDuplicatesPanel'

interface SlimNode { id: string; name: string; parent_id: string | null; generation: number; status: string; relation: string | null; rejection_reason?: string | null }
interface LogItem { batchId: string; selfId: string; selfName: string; count: number; at: string; by: string; undone: boolean; canUndo: boolean; merged?: number }
interface Cand { id: string; name: string; tier: 'green' | 'yellow'; reason: string; wroteParent: string; wroteSelf: string; below: number }
interface Payload { nodes: SlimNode[]; generations: GenerationStat[]; notDup: string[]; log: LogItem[]; isAdmin?: boolean }
interface Sug { key: string; ids: string[]; pid: string; high: boolean; reason: string }
type St = 'ok' | 'wait' | 'no'
type Dlg =
  | { kind: 'merge'; ids: string[]; keepId: string; name: string }
  | { kind: 'reject'; id: string; reason: string }
  | { kind: 'add'; id: string; name: string; relation: 'בן' | 'חתן'; similar?: string; existing?: { id: string; name: string } }
interface Toast { msg: string; err?: boolean; undo?: () => Promise<boolean> }

const fmt = (n: number) => n.toLocaleString('en-US')
const stOf = (s: string | null | undefined): St => (s === 'verified' ? 'ok' : s === 'rejected' ? 'no' : 'wait')
const ST: Record<St, string> = { ok: 'מאושר', wait: 'ממתין לאישור', no: 'נדחה' }
const FAMS_STEP = 30

function when(iso: string) {
  const diff = Date.now() - Date.parse(iso)
  if (diff < 60_000) return 'עכשיו'
  return new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export default function NewTreePage() {
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState('')
  const [selId, setSelId] = useState<string | null>(null)
  // 🔴 (13.12) 'dups' — מסך הכפילויות האחד (החלטת שלמה: מסך אחד, מיד), במקום
  // שש הלשוניות במסך הקודם. אותו כלל כפילות ואותו מיזוג כמו בכל העץ.
  const [view, setView] = useState<'person' | 'gen' | 'dups'>('person')
  const [dupLevel, setDupLevel] = useState<'all' | 'high' | 'mid'>('all')
  const [dupGen, setDupGen] = useState(0)
  const [dupLimit, setDupLimit] = useState(FAMS_STEP)
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    if (sp.get('view') === 'dups') void Promise.resolve().then(() => setView('dups'))
    // 🔴 (15.12) "פתיחה במסך הייחוס" מהכרטסת נוחת כאן, על האדם שנבחר (העץ הישן הוסתר).
    const focus = sp.get('focus')
    if (focus) void Promise.resolve().then(() => setSelId(focus))
  }, [])
  const [gen, setGen] = useState(1)
  const [famLimit, setFamLimit] = useState(FAMS_STEP)
  const [merge, setMerge] = useState<{ pid: string; ids: Set<string> } | null>(null)
  const [flash, setFlash] = useState<Set<string>>(new Set())
  const [toastS, setToastS] = useState<Toast | null>(null)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [dlg, setDlg] = useState<Dlg | null>(null)
  // 🔗 הצעות איחוד בשרשרת (רמות B–D) שהמנהל סימן — מתאפס בכל בחירת אדם אחר.
  const [accept, setAccept] = useState<Set<string>>(new Set())
  // 🔴 (13.12) חלונית האישור האחידה — אותה חלונית כמו בכרטסת.
  const [approveDlg, setApproveDlg] = useState<{ id: string; accept: string[] } | null>(null)
  // 🔍 "מי כתב את השם הזה?" — משפחות לחיבור לדור הנבחר.
  const [cands, setCands] = useState<{ forId: string; list: Cand[]; sel: Set<string>; loading: boolean; progress: string } | null>(null)
  const [q, setQ] = useState('')
  const [hitsOpen, setHitsOpen] = useState(false)
  const qRef = useRef<HTMLInputElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const toast = useCallback((msg: string, opts: { err?: boolean; undo?: () => Promise<boolean> } = {}) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToastS({ msg, ...opts })
    toastTimer.current = setTimeout(() => setToastS(null), 5000)
  }, [])
  const flashIds = (ids: string[]) => { setFlash(new Set(ids)); setTimeout(() => setFlash(new Set()), 1300) }

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/lineage/new-tree', { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j) { setError(j?.error ?? 'שגיאה בטעינת העץ'); return }
      setData(j as Payload); setError('')
    } catch { setError('שגיאת רשת בטעינת העץ') }
  }, [])
  useEffect(() => { void Promise.resolve().then(load) }, [load])

  // ── העץ בזיכרון ──
  const nodes = useMemo<NewTreeNode[]>(() =>
    (data?.nodes ?? []).map(n => ({ ...n, approved_at: null, approved_by: null, approval_source: null, approval_note: null })), [data])
  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])
  const kidsOf = useMemo(() => {
    const m = new Map<string, NewTreeNode[]>()
    for (const n of nodes) if (n.parent_id) { const a = m.get(n.parent_id); if (a) a.push(n); else m.set(n.parent_id, [n]) }
    return m
  }, [nodes])
  const byGen = useMemo(() => {
    const m = new Map<number, NewTreeNode[]>()
    for (const n of nodes) { const a = m.get(n.generation); if (a) a.push(n); else m.set(n.generation, [n]) }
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

  const counts = useCallback((id: string) => {
    const ch = kidsOf.get(id) ?? []
    return { children: ch.length, grand: ch.reduce((s, k) => s + (kidsOf.get(k.id)?.length ?? 0), 0) }
  }, [kidsOf])
  const descendants = useCallback((id: string) => {
    const out: NewTreeNode[] = []
    const stack = [...(kidsOf.get(id) ?? [])]
    const seen = new Set<string>()
    while (stack.length) { const k = stack.pop()!; if (seen.has(k.id)) continue; seen.add(k.id); out.push(k); stack.push(...(kidsOf.get(k.id) ?? [])) }
    return out
  }, [kidsOf])

  // ── הצעות מיזוג לכל אב: דמיון שם (גם בכתיב אחר) + הכלל המחמיר ──
  const dupGroups = useMemo(() => findSiblingDuplicates(nodes, notDup), [nodes, notDup])
  const sugByParent = useMemo(() => {
    const strict = new Map<string, string[][]>()
    for (const g of dupGroups) if (g.parentId) strict.set(g.parentId, [...(strict.get(g.parentId) ?? []), g.nodeIds])
    const m = new Map<string, Sug[]>()
    for (const [pid, kids] of kidsOf) {
      if (kids.length < 2) continue
      const pName = byId.get(pid)?.name ?? ''
      const cl = clusterSimilarKids(kids, pName, notDup, strict.get(pid) ?? [])
      if (cl.length) m.set(pid, cl.map(c => ({ key: c.key, ids: c.ids, pid, ...describeCluster(c.ids.map(id => byId.get(id)?.name ?? ''), pName) })))
    }
    return m
  }, [dupGroups, kidsOf, byId, notDup])
  // כל ההצעות בעץ, מלמעלה למטה — למסך הכפילויות.
  const allSugs = useMemo(() => [...sugByParent.values()].flat()
    .map(c => ({ ...c, gen: (byId.get(c.pid)?.generation ?? 0) + 1 }))
    .sort((a, b) => a.gen - b.gen || (byId.get(a.pid)?.name ?? '').localeCompare(byId.get(b.pid)?.name ?? '', 'he')), [sugByParent, byId])
  const sugsPerGen = useMemo(() => {
    const m = new Map<number, number>()
    for (const [pid, s] of sugByParent) { const g = (byId.get(pid)?.generation ?? 0) + 1; m.set(g, (m.get(g) ?? 0) + s.length) }
    return m
  }, [sugByParent, byId])

  // 🔴 אותה planSmartApproval שהשרת מריץ: מה יתאחד ומה יתאשר.
  const plan = useMemo(() => (cur ? planSmartApproval(nodes, cur.id, notDup, { accept, isAdmin: !!data?.isAdmin }) : null), [nodes, cur, notDup, accept, data])
  const genStat = useMemo(() => new Map((data?.generations ?? []).map(g => [g.generation, g])), [data])

  const hits = useMemo(() => {
    const s = q.trim()
    if (s.length < 2) return []
    const match = nameMatcher(s)
    const exact: NewTreeNode[] = [], fuzzy: NewTreeNode[] = []
    for (const n of nodes) {
      if (n.name.includes(s)) { exact.push(n); if (exact.length >= 8) break }
      else if (fuzzy.length < 8 && match(n.name)) fuzzy.push(n)
    }
    return [...exact, ...fuzzy].slice(0, 8)
  }, [q, nodes])

  // ── מקלדת: "/" לחיפוש, Escape סוגר שכבה / יוצא ממצב מיזוג ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (dlg) { if (!busy) setDlg(null) } else if (menu) setMenu(null); else if (merge) setMerge(null)
        setHitsOpen(false)
        return
      }
      const tag = (document.activeElement?.tagName ?? '').toUpperCase()
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && !dlg) { e.preventDefault(); qRef.current?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dlg, menu, merge, busy])
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true) }
  }, [menu])

  // ── פעולות ──
  async function post(body: object, url = '/api/admin/lineage/new-tree') {
    setBusy(true)
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => null)
      if (!r.ok) { toast(j?.error ?? 'הפעולה נכשלה', { err: true }); await load(); return null }
      return (j ?? {}) as Record<string, unknown>
    } catch { toast('שגיאת רשת', { err: true }); return null } finally { setBusy(false) }
  }
  const undoWith = (body: object, url?: string) => async () => {
    const j = await post(body, url)
    if (j) { await load(); toast('בוטל. הכול חזר למצב הקודם') }
    return !!j
  }

  function pick(id: string) {
    setSelId(id); setView('person'); setAccept(new Set()); setHitsOpen(false); setMenu(null)
    setCands(c => (c && c.forId === id ? c : null))
  }

  // 🔴 (13.12) אישור = החלונית האחידה ("שים לב: באישור זה יאושרו גם הדורות…").
  // הביצוע בשרת: lib/lineageApproveUnified — כמו בכרטסת ובעץ הקטן.
  function approve(id: string, acceptList: string[] = []) {
    if (!byId.has(id)) return
    setApproveDlg({ id, accept: acceptList })
  }
  async function approved(id: string, r: ApproveResult) {
    setApproveDlg(null)
    if (r.already) { toast('כבר מאושר'); return }
    if (r.selfId && id === curId) setSelId(r.selfId)
    setAccept(new Set()); await load(); flashIds(r.ids ?? [])
    toast(approveSummary(r, shortName(byId.get(id)?.name ?? '')),
      r.batchId ? { undo: undoWith({ action: 'undo', batchId: r.batchId }) } : {})
  }
  async function reject(id: string, reason: string) {
    const n = byId.get(id)
    if (!n || !reason.trim()) return
    const j = await post({ action: 'reject', nodeId: id, reason }) as { ids?: string[] } | null
    if (!j) return
    setDlg(null); await load()
    const d = Math.max((j.ids?.length ?? 1) - 1, 0)
    toast(`נדחה ${shortName(n.name)}${d ? ` ו-${fmt(d)} צאצאים` : ''}`)
  }
  async function pending(id: string) {
    const n = byId.get(id)
    if (!n) return
    const ids = planNewTreePending(nodes, id)
    if (!ids.length) return
    const below = ids.length - (ids.includes(id) ? 1 : 0)
    if (below > 0) {
      const msg = n.status === 'rejected'
        ? `להחזיר את ${n.name} לממתין?\nהדחייה מתבטלת גם ל-${below} דורות שנדחו איתו, ומי שנפסל בגללה חוזר לממתין.`
        : `להחזיר את ${n.name} לממתין?\nגם ${below} מאושרים שמתחתיו יחזרו לממתין (אין מאושר מתחת לממתין).`
      if (!window.confirm(msg)) return
    }
    const j = await post({ action: 'pending', nodeId: id }) as { keptProtected?: number } | null
    if (!j) return
    await load()
    toast(j.keptProtected ? `${shortName(n.name)} חזר לממתין. ${j.keptProtected} דורות מהקובץ המאושר נשארו מאושרים` : `${shortName(n.name)} חזר לממתין`)
  }

  function startMerge(pid: string, ids: string[] = []) { setMerge({ pid, ids: new Set(ids) }); setMenu(null) }
  function toggleMark(id: string) {
    const n = byId.get(id)
    if (!n?.parent_id) return
    if (!merge) { startMerge(n.parent_id, [id]); toast('מצב מיזוג: לחצו על עוד שמות מאותו אב'); return }
    if (n.parent_id !== merge.pid) { toast('ממזגים רק אחים תחת אותו אב', { err: true }); return }
    const ids = new Set(merge.ids)
    if (ids.has(id)) ids.delete(id); else ids.add(id)
    setMerge({ ...merge, ids })
  }
  async function dismiss(ids: string[]) {
    const j = await post({ action: 'not-dup', nodeIds: ids }) as { added?: [string, string][] } | null
    if (!j) return
    await load()
    toast('סומן: לא אותו אדם. ההצעה לא תחזור', j.added?.length ? { undo: undoWith({ action: 'not-dup-undo', pairs: j.added }) } : {})
  }
  function openMergeDialog(ids: string[]) {
    if (ids.length < 2) { toast('צריך לפחות שני שמות למיזוג', { err: true }); return }
    const ms = ids.map(id => byId.get(id)).filter((k): k is NewTreeNode => !!k)
    // ברירת מחדל: רשומה שלא נדחתה, ואז זו עם הכי הרבה ילדים.
    const def = [...ms].sort((a, b) => Number(b.status !== 'rejected') - Number(a.status !== 'rejected') || counts(b.id).children - counts(a.id).children)[0]
    setMenu(null)
    setDlg({ kind: 'merge', ids: ms.map(m => m.id), keepId: def.id, name: def.name })
  }
  async function doMerge() {
    if (!dlg || dlg.kind !== 'merge') return
    const name = dlg.name.trim()
    if (name.length < 2) { toast('השם קצר מדי', { err: true }); return }
    const { ids, keepId } = dlg
    // אחים באותו דור — אין מה למזג כלפי מעלה (ההורה משותף). הסטטוס לפי ההחלטה מ-03.12.
    const j = await post({ keepId, mergeIds: ids.filter(x => x !== keepId), finalName: name, cascadeUp: false, statusRule: 'any-verified' }, '/api/admin/lineage/merge') as { batchId?: string } | null
    if (!j) return
    setDlg(null); setMerge(null)
    if (curId && ids.includes(curId) && curId !== keepId) setSelId(keepId)
    await load(); flashIds([keepId])
    toast(`${ids.length} רשומות מוזגו ל"${shortName(name)}"`,
      j.batchId ? { undo: undoWith({ batchId: j.batchId }, '/api/admin/lineage/merge/undo') } : {})
  }
  async function saveChild() {
    if (!dlg || dlg.kind !== 'add') return
    const name = dlg.name.trim()
    if (name.length < 2) return
    // כמו במוקאפ: שם דומה לאח קיים — אזהרה, ולחיצה נוספת מוסיפה בכל זאת.
    if (!dlg.similar) {
      const sk = nameSkeleton(name, byId.get(dlg.id)?.name ?? '')
      const sim = (kidsOf.get(dlg.id) ?? []).find(k => { const r = nameSimilarity(sk, nameSkeleton(k.name, byId.get(dlg.id)?.name ?? '')); return r.shared >= 2 && r.ratio >= 0.6 })
      if (sim) { setDlg({ ...dlg, similar: sim.name }); return }
    }
    setBusy(true)
    const r = await fetch('/api/admin/lineage/new-tree', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add-child', parentId: dlg.id, name, relation: dlg.relation }),
    }).catch(() => null)
    const j = await r?.json().catch(() => null)
    setBusy(false)
    if (!r || !r.ok) {
      if (j?.existing) { setDlg({ ...dlg, existing: j.existing }); return }
      toast(j?.error ?? 'ההוספה נכשלה', { err: true }); return
    }
    setDlg(null)
    await load()
    pick(j.id)
    toast('נוסף. אלה המשפחות שכתבו את השם הזה')
    await loadCands(j.id)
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
    setBusy(true)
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
    if (failed.length) toast(`לא חוברו: ${failed.join(', ')}`, { err: true })
    await load()
    await loadCands(cur.id)
    setCands(c => (c ? { ...c, progress: `חוברו ${ok} משפחות` } : c))
  }

  function rowClick(id: string) {
    if (merge) { toggleMark(id); return }
    pick(id)
  }
  function openMenuAt(id: string, x: number, y: number) { setMenu({ id, x, y }) }
  function onGen(g: number, detail: number) {
    setGen(g); setFamLimit(FAMS_STEP); setMenu(null)
    setView(view === 'gen' && g === gen && detail > 1 ? 'person' : 'gen')
  }

  if (error) return <div className="lt"><style>{NEW_TREE_CSS}</style><h1>עץ הדורות</h1><p className="reason" role="alert">{error}</p></div>
  if (!data || !cur || !plan) return <div className="lt"><style>{NEW_TREE_CSS}</style><div className="top"><div><h1>עץ הדורות</h1><p>טוען את העץ…</p></div></div></div>

  // ── רכיבים ──
  const countTxt = (id: string) => {
    const c = counts(id)
    return <><b className="num">{fmt(c.children)}</b> ילדים{c.grand ? <> · <b className="num">{fmt(c.grand)}</b> נכדים</> : null}</>
  }
  const row = (n: NewTreeNode, o: { noChip?: boolean } = {}) => {
    const s = stOf(n.status)
    const can = !!merge && n.parent_id === merge.pid
    const mk = can && merge!.ids.has(n.id)
    const cls = ['row', n.id === cur.id ? 'sel' : '', can ? 'can' : '', mk ? 'mk' : '', flash.has(n.id) ? 'flash' : ''].filter(Boolean).join(' ')
    return (
      <div key={n.id} className={cls} role="button" tabIndex={0} aria-pressed={mk}
        onClick={() => !busy && rowClick(n.id)}
        onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); if (!busy) rowClick(n.id) } }}
        onContextMenu={e => { e.preventDefault(); openMenuAt(n.id, e.clientX, e.clientY) }}>
        <span className="mark"><span className={`dot d-${s}`} /></span>
        <span className="nm"><span className={`t-${s}`}><bdi>{n.name}</bdi></span><small>{countTxt(n.id)}</small></span>
        {!o.noChip && <span className={`chip c-${s}`}>{ST[s]}</span>}
        <button className="more" aria-label={`פעולות על ${shortName(n.name)}`}
          onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openMenuAt(n.id, r.right, r.bottom + 4) }}>⋯</button>
      </div>
    )
  }
  const sugCard = (c: Sug) => (
    <div key={c.key} className="sug">
      <div className="sh">
        <span className={`lvl${c.high ? '' : ' mid'}`}>{c.high ? 'דמיון גבוה' : 'דמיון בינוני'}</span>
        <b>נראה כמו אדם אחד · {c.ids.length} רשומות</b>
        <span>{c.reason}</span>
      </div>
      <div className="rows">{c.ids.map(id => byId.get(id)).filter((k): k is NewTreeNode => !!k).map(k => row(k))}</div>
      <div className="acts">
        <button className="btn pri sm" disabled={busy} onClick={() => { startMerge(c.pid, c.ids); openMergeDialog(c.ids) }}>מזג אותם ←</button>
        <button className="btn sm" disabled={busy} onClick={() => { startMerge(c.pid, c.ids); toast('הוסיפו או הוציאו שמות בלחיצה') }}>לבחור ידנית</button>
        <button className="btn sm" disabled={busy} onClick={() => void dismiss(c.ids)}>לא אותו אדם</button>
      </div>
    </div>
  )
  const crumb = (
    <nav className="crumb" aria-label="השרשרת">
      {path.map((c, i) => (
        <span key={c.id} style={{ display: 'contents' }}>
          {i > 0 && <span className="sep">‹</span>}
          <button title={c.name} onClick={() => pick(c.id)} onContextMenu={e => { e.preventDefault(); openMenuAt(c.id, e.clientX, e.clientY) }}>
            <span className={`dt d-${stOf(c.status)}`} /><i>{c.generation}</i><span className={`t-${stOf(c.status)}`}>{shortName(c.name)}</span>
          </button>
        </span>
      ))}
    </nav>
  )

  // 🔴 (13.12) מסך הכפילויות האחד
  const viewDups = () => {
    const list = allSugs.filter(c => (dupLevel === 'all' || (dupLevel === 'high') === c.high) && (!dupGen || c.gen === dupGen))
    const gensWith = [...new Set(allSugs.map(c => c.gen))].sort((a, b) => a - b)
    const high = allSugs.filter(c => c.high).length
    return (
      <section className="card">
        <div className="focus">
          <div className="g">כפילויות ומיזוגים</div>
          <h2>כל הכפילויות בעץ, במקום אחד</h2>
          <div className="meta">
            <span><b className="num">{fmt(allSugs.length)}</b> הצעות מיזוג</span>
            <span><b className="num">{fmt(high)}</b> בדמיון גבוה</span>
            <span><b className="num">{fmt(allSugs.length - high)}</b> בדמיון בינוני</span>
          </div>
        </div>
        <div className="sec">
          <p style={{ margin: '0 0 10px', fontSize: 12.5, lineHeight: 1.7, color: '#475569' }}>
            כפילות = אחים תחת אותו אב שנראים כמו אדם אחד. מיזוג של אב מאחד גם את הילדים הזהים שמתחתיו,
            ולכן כדאי להתחיל מהדור הגבוה. אחרי כל מיזוג הקובץ המאושר, סדר הדורות בכרטסות והבדיקה המעמיקה מתעדכנים מיד.
            &quot;לא אותו אדם&quot; נשמר לתמיד ולא יחזור בשום מסך.
          </p>
          <div className="tools" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {([['all', 'הכול'], ['high', 'דמיון גבוה'], ['mid', 'דמיון בינוני']] as const).map(([k, l]) => (
              <button key={k} className={`btn sm${dupLevel === k ? ' on' : ''}`} onClick={() => { setDupLevel(k); setDupLimit(FAMS_STEP) }}>{l}</button>
            ))}
            <select aria-label="סינון לפי דור" value={dupGen} onChange={e => { setDupGen(Number(e.target.value)); setDupLimit(FAMS_STEP) }}
              style={{ fontFamily: 'inherit', fontSize: 12.5, padding: '4px 8px', borderRadius: 8, border: '1px solid #CBD5E1' }}>
              <option value={0}>כל הדורות</option>
              {gensWith.map(g => <option key={g} value={g}>דור {g}</option>)}
            </select>
          </div>
          {!list.length && <div className="empty">אין הצעות מיזוג בסינון הזה.</div>}
          {list.slice(0, dupLimit).map(c => (
            <div key={c.key}>
              <div style={{ fontSize: 11.5, color: '#64748B', margin: '12px 0 4px' }}>
                דור {c.gen} · תחת <button className="link" onClick={() => pick(c.pid)}><bdi>{shortName(byId.get(c.pid)?.name ?? '')}</bdi></button>
              </div>
              {sugCard(c)}
            </div>
          ))}
          {list.length > dupLimit && (
            <button className="btn sm" style={{ marginTop: 10 }} onClick={() => setDupLimit(l => l + FAMS_STEP)}>
              הצג עוד ({fmt(list.length - dupLimit)} נותרו)
            </button>
          )}
        </div>
        <div className="sec">
          <SelfDuplicatesPanel onLocate={id => pick(id)} onFixed={() => { void load() }} />
        </div>
      </section>
    )
  }

  // כיוון א: תיק אדם
  const viewPerson = () => {
    const g = cur.generation
    const kids = kidsOf.get(cur.id) ?? []
    const cl = sugByParent.get(cur.id) ?? []
    const inCl = new Set(cl.flatMap(c => c.ids))
    const rest = kids.filter(k => !inCl.has(k.id))
      .sort((a, b) => kidSortKey(a.name, cur.name).localeCompare(kidSortKey(b.name, cur.name), 'he'))
    const s = stOf(cur.status)
    const manualOn = !!merge && merge.pid === cur.id
    return (
      <>
        {crumb}
        <section className="card">
          <div className="focus">
            <div className="g">דור {g}</div>
            <h2 className={`t-${s}`}><bdi>{cur.name}</bdi></h2>
            <div className="meta">
              <span className={`chip c-${s}`}>{ST[s]}</span>
              <span>{countTxt(cur.id)}</span>
              {cl.length > 0 && <span><b className="num">{cl.length}</b> הצעות מיזוג בילדים</span>}
            </div>
          </div>
          {cl.length > 0 && (
            <div className="sec">
              <div className="sech"><h3>הצעות מיזוג <span>· לפי דמיון בשם</span></h3></div>
              {cl.map(sugCard)}
            </div>
          )}
          <div className="sec">
            <div className="sech">
              <h3>{cl.length ? 'שאר הילדים' : 'הילדים'} <span>· דור {g + 1} · {fmt(rest.length)}</span></h3>
              {kids.length > 1 && (
                <div className="tools">
                  <button className={`btn sm${manualOn ? ' on' : ''}`} onClick={() => (manualOn ? setMerge(null) : startMerge(cur.id))}>
                    {manualOn ? 'במצב מיזוג' : 'מיזוג ידני'}
                  </button>
                </div>
              )}
            </div>
            {rest.length > 0
              ? <div className="rows">{rest.map(k => row(k))}</div>
              : (!kids.length && <div className="empty">אין ילדים רשומים תחתיו. אפשר להוסיף דור בקליק ימני.</div>)}
          </div>
        </section>
      </>
    )
  }

  // כיוון ג: כל הדור, מקובץ לפי אב
  const viewGen = () => {
    const inGen = byGen.get(gen) ?? []
    const st = genStat.get(gen)
    const sugCount = sugsPerGen.get(gen) ?? 0
    const head = (
      <div className="boardh">
        <div><div className="lbl">כל הדור</div><h2>דור {gen} · לפי אב</h2></div>
        <p><b className="num">{fmt(st?.approved ?? 0)}</b> מאושרים מתוך <b className="num">{fmt(st?.total ?? inGen.length)}</b> · <b className="num">{fmt(sugCount)}</b> הצעות מיזוג</p>
      </div>
    )
    if (!inGen.length) return <>{head}<div className="empty">אין אנשים בדור {gen}. בחרו דור אחר בסרגל.</div></>
    const pids = [...new Set(inGen.map(n => n.parent_id))]
    // משפחות עם הצעות מיזוג קודם, ואז לפי שם האב.
    const fams = pids.map(pid => ({ pid, par: pid ? byId.get(pid) ?? null : null }))
      .sort((a, b) => Number(sugByParent.has(b.pid ?? '')) - Number(sugByParent.has(a.pid ?? ''))
        || (a.par?.name ?? '').localeCompare(b.par?.name ?? '', 'he'))
    const shown = fams.slice(0, famLimit)
    return (
      <>
        {head}
        <div className="board">
          {shown.map(({ pid, par }) => {
            const kids = pid ? kidsOf.get(pid) ?? [] : inGen.filter(n => !n.parent_id)
            const cl = pid ? sugByParent.get(pid) ?? [] : []
            const inCl = new Set(cl.flatMap(c => c.ids))
            const ps = stOf(par?.status)
            return (
              <section key={pid ?? 'root'} className={`card fam${kids.length > 6 || fams.length === 1 ? ' wide' : ''}`}>
                {par ? (
                  <button className="famh" onClick={() => pick(par.id)} onContextMenu={e => { e.preventDefault(); openMenuAt(par.id, e.clientX, e.clientY) }}>
                    <span>
                      <b className={`t-${ps}`}><bdi>{par.name}</bdi></b>
                      <small>דור {gen - 1} · {ST[ps]} · {fmt(kids.length)} ילדים{cl.length ? ` · ${cl.length} הצעות מיזוג` : ''}</small>
                    </span>
                    <span className={`chip c-${ps}`}>{ST[ps]}</span>
                  </button>
                ) : <div className="famh"><span><b>ראש העץ</b></span></div>}
                {cl.length > 0 && <div style={{ padding: 'var(--s3)' }}>{cl.map(sugCard)}</div>}
                <div className="body">{kids.filter(k => !inCl.has(k.id)).map(k => row(k, { noChip: true }))}</div>
              </section>
            )
          })}
        </div>
        {fams.length > shown.length && (
          <div className="more-fams">
            <button className="btn" onClick={() => setFamLimit(l => l + FAMS_STEP)}>הצג עוד משפחות · נותרו {fmt(fams.length - shown.length)}</button>
          </div>
        )}
      </>
    )
  }

  // פאנל הפעולה
  const panel = () => {
    const s = stOf(cur.status)
    const short = shortName(cur.name)
    const upWait = Math.max(plan.steps.filter(st => st.id !== cur.id).length, 0)
    const bad = plan.rejected.filter(r => r.id !== cur.id)
    const doMerges = selectedMerges(plan)
    const pendingBelow = descendants(cur.id).filter(k => k.status !== 'verified' && k.status !== 'rejected').length
    const kidsNow = counts(cur.id).children
    const canAdd = cur.status === 'verified' && cur.generation + 1 > 5
    const mergeList = plan.merges.length > 0 && (
      <SmartMergeList merges={plan.merges} accept={accept} disabled={busy}
        onToggle={k => setAccept(prev => { const nx = new Set(prev); if (nx.has(k)) nx.delete(k); else nx.add(k); return nx })} />
    )
    let body: React.ReactNode
    if (s === 'wait') {
      body = (
        <>
          <ul className="eff">
            <li><span className="i up">✓</span><span><b>{short} יאושר</b>דור {cur.generation}</span></li>
            <li><span className="i up">↑</span><span><b>{upWait ? `${upWait} ${upWait === 1 ? 'אב ממתין יאושר' : 'אבות ממתינים יאושרו'} איתו` : 'כל מי שמעליו כבר מאושר'}</b>האישור עולה למעלה בשרשרת.</span></li>
            <li><span className="i dn">↓</span><span><b>הילדים לא משתנים</b>{kidsNow ? `${fmt(kidsNow)} ילדים נשארים ממתינים.` : 'אישור לא יורד למטה.'}</span></li>
          </ul>
          {bad.length > 0 && <p className="warn">בשרשרת יש דור שנדחה ({shortName(bad[0].name)}). מחזירים אותו לממתין, ואז מאשרים.</p>}
          {mergeList}
          <div className="btns">
            <button className="btn ok wide" disabled={busy || bad.length > 0} onClick={() => void approve(cur.id, [...accept])}>
              {busy ? 'מאשר…' : `אשר את ${short} ←`}
            </button>
            <button className="btn danger wide" disabled={busy} onClick={() => setDlg({ kind: 'reject', id: cur.id, reason: '' })}>דחה…</button>
          </div>
        </>
      )
    } else if (s === 'ok') {
      body = (
        <>
          <ul className="eff">
            <li><span className="i up">✓</span><span><b>מאושר</b>השרשרת שמעליו מאושרת.</span></li>
            {pendingBelow > 0 && <li><span className="i dn">↓</span><span><b>{fmt(pendingBelow)} צאצאים ממתינים</b>כל אחד מאושר בנפרד.</span></li>}
          </ul>
          {mergeList}
          <div className="btns">
            {doMerges.length > 0 && (
              <button className="btn ok wide" disabled={busy} onClick={() => void approve(cur.id, [...accept])}>
                {`אחד ${doMerges.length === 1 ? 'את הכפילות' : `${doMerges.length} כפילויות`} בשרשרת`}
              </button>
            )}
            <button className="btn danger wide" disabled={busy} onClick={() => setDlg({ kind: 'reject', id: cur.id, reason: '' })}>דחה…</button>
            <button className="btn wide" disabled={busy} onClick={() => void pending(cur.id)}>החזר לממתין</button>
          </div>
        </>
      )
    } else {
      body = (
        <>
          <div className="reason"><b>נדחה.</b> {cur.rejection_reason || 'לא נרשמה סיבה.'}</div>
          <p className="note">כל הצאצאים שתחתיו נפסלים איתו.</p>
          <div className="btns" style={{ marginTop: 'var(--s3)' }}>
            <button className="btn wide" disabled={busy} onClick={() => void pending(cur.id)}>החזר לממתין</button>
          </div>
        </>
      )
    }
    const gens = (data.generations ?? []).filter(g => g.total > 0)
    return (
      <>
        <section className="card act" aria-live="polite">
          <div className="lbl">הנבחר · דור {cur.generation}</div>
          <h2 className={`t-${s}`}><bdi>{cur.name}</bdi></h2>
          <span className={`chip c-${s}`}>{ST[s]}</span>
          {body}
          <p className="note">
            <button className="link" disabled={busy || !cur.parent_id} onClick={() => void loadCands(cur.id)}>מי כתב את השם הזה?</button>
            {' · '}
            <button className="link" disabled={busy || !canAdd} title={canAdd ? undefined : cur.generation + 1 <= 5 ? 'דורות 2–5 נקבעים בקובץ המאושר' : 'מוסיפים דור רק מתחת לדור מאושר'}
              onClick={() => setDlg({ kind: 'add', id: cur.id, name: '', relation: 'בן' })}>הוסף דור מתחתיו</button>
          </p>
          <p className="note">טיפ: קליק ימני על כל שם פותח את כל הפעולות.</p>
        </section>

        {cands && cands.forId === cur.id && (
          <section className="card act cands" aria-label="משפחות שכתבו את השם">
            <div className="lbl">משפחות שכתבו את <bdi>{short}</bdi> בדור {cur.generation}</div>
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
                              <small>{c.tier === 'green' ? 'התאמה מלאה · ' : 'התאמה חלקית · '}{c.reason}</small>
                              <small>כתבו: <bdi>{c.wroteParent}</bdi> ← <bdi>{c.wroteSelf}</bdi>{c.below > 0 ? ` · ועוד ${c.below} דורות מתחת` : ''}</small>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    {cur.status !== 'verified' && <p className="warn">הדור הזה עדיין ממתין. אפשר לחבר, אבל כדאי לאשר אותו קודם.</p>}
                    <div className="btns">
                      <button className="btn pri wide" disabled={busy || !cands.sel.size} onClick={() => void connectCands()}>
                        {busy ? cands.progress || 'מחבר…' : `חבר ${cands.sel.size} משפחות ל${short}`}
                      </button>
                    </div>
                  </>
                )}
            {!busy && cands.progress && <p className="note">{cands.progress}</p>}
            <div className="btns" style={{ marginTop: 'var(--s2)' }}><button className="btn wide" onClick={() => setCands(null)}>סגור</button></div>
          </section>
        )}

        <section className="card ladder" aria-label="התקדמות לפי דור">
          <div className="lbl" style={{ marginBottom: 'var(--s2)' }}>מאושרים בכל דור</div>
          {gens.map(g => (
            <div key={g.generation} className={`lad${g.generation === cur.generation ? ' here' : ''}`}>
              <span>דור {g.generation}</span>
              <div className="bar"><i style={{ width: `${(g.approved / g.total) * 100}%` }} /></div>
              <span className="n num">{fmt(g.approved)}/{fmt(g.total)}</span>
            </div>
          ))}
          {data.log.length > 0 && (
            <details className="log" style={{ marginTop: 'var(--s3)' }}>
              <summary>יומן אישורים</summary>
              {data.log.map(l => (
                <div key={l.batchId} className={l.undone ? 'gone' : ''}>
                  {l.by} אישר את <bdi>{shortName(l.selfName)}</bdi>{l.count > 1 ? ` ועוד ${l.count - 1} ${l.count - 1 === 1 ? 'אב' : 'אבות'}` : ''}{(l.merged ?? 0) > 0 ? ` · איחד ${l.merged}` : ''} · {when(l.at)}
                  {l.undone && ' · בוטל'}
                  {l.canUndo && <> · <button className="link" disabled={busy} onClick={() => void undoWith({ action: 'undo', batchId: l.batchId })()}>בטל</button></>}
                </div>
              ))}
            </details>
          )}
        </section>
      </>
    )
  }

  // סרגל הדורות 1–12 (ועוד, אם יש)
  const maxGen = Math.max(12, ...nodes.map(n => n.generation))
  const gensBar = (
    <div className="gens" role="tablist" aria-label="דורות">
      {Array.from({ length: maxGen }, (_, i) => i + 1).map(g => {
        const st = genStat.get(g)
        const total = st?.total ?? 0
        const ok = st?.approved ?? 0
        const here = cur.generation === g
        const active = view === 'gen' && gen === g
        const sugs = sugsPerGen.get(g) ?? 0
        return (
          <button key={g} className={`gen${active ? ' on' : ''}${here ? ' here' : ''}`} role="tab" aria-selected={active}
            disabled={!total} title={total ? undefined : 'אין אנשים בדור הזה'} onClick={e => onGen(g, e.detail)}>
            <span className="gl">דור {g}{here ? ' · כאן' : ''}</span>
            <span className="gn num">{total ? `${fmt(ok)}/${fmt(total)}` : '—'}</span>
            <span className="gb"><i style={{ width: `${total ? (ok / total) * 100 : 0}%` }} /></span>
            {sugs > 0 && <span className="gd">{fmt(sugs)} למיזוג</span>}
          </button>
        )
      })}
    </div>
  )

  // תפריט קליק ימני / כפתור ⋯
  const menuEl = menu && (() => {
    const n = byId.get(menu.id)
    if (!n) return null
    const p = planSmartApproval(nodes, n.id, notDup, { isAdmin: !!data.isAdmin })
    const upWait = p.steps.length
    const canApprove = n.status !== 'rejected' && !p.rejected.length && (p.steps.length > 0 || p.merges.some(m => m.selected))
    const canPending = planNewTreePending(nodes, n.id).length > 0
    const canAdd = n.status === 'verified' && n.generation + 1 > 5
    const marked = !!merge && merge.ids.has(n.id)
    return (
      <div className="ctx" role="menu" onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}
        style={{ left: 8, top: 8 }}
        ref={el => {
          if (!el) return
          const r = el.getBoundingClientRect()
          el.style.left = `${Math.max(8, Math.min(menu.x - r.width, window.innerWidth - r.width - 8))}px`
          el.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - r.height - 8))}px`
          if (!el.contains(document.activeElement)) (el.querySelector('button:not(:disabled)') as HTMLButtonElement | null)?.focus()
        }}>
        <div className="ch"><bdi className={`t-${stOf(n.status)}`}>{shortName(n.name)}</bdi><small>דור {n.generation} · {ST[stOf(n.status)]}</small></div>
        <button role="menuitem" className="x-ok" disabled={busy || !canApprove} onClick={() => { setMenu(null); void approve(n.id) }}>
          <i>✓</i>אשר{upWait > 1 ? ` (ועוד ${upWait - 1} אבות)` : ''}
        </button>
        <button role="menuitem" className="x-no" disabled={busy || n.status === 'rejected'} onClick={() => { setMenu(null); setDlg({ kind: 'reject', id: n.id, reason: '' }) }}>
          <i>✕</i>דחה, וכל מי שתחתיו נפסל
        </button>
        <button role="menuitem" className="x-mg" disabled={busy || !n.parent_id} onClick={() => { setMenu(null); toggleMark(n.id) }}>
          <i>{marked ? '−' : '⧉'}</i>{marked ? 'הוצא מהמיזוג' : 'סמן למיזוג'}
        </button>
        <hr />
        <button role="menuitem" onClick={() => pick(n.id)}><i>←</i>עבור אליו</button>
        <button role="menuitem" disabled={busy || !canAdd} title={canAdd ? undefined : n.generation + 1 <= 5 ? 'דורות 2–5 נקבעים בקובץ המאושר' : 'מוסיפים דור רק מתחת לדור מאושר'}
          onClick={() => { setMenu(null); setDlg({ kind: 'add', id: n.id, name: '', relation: 'בן' }) }}><i>+</i>הוסף דור מתחתיו</button>
        <button role="menuitem" disabled={busy || !n.parent_id} onClick={() => { pick(n.id); void loadCands(n.id) }}><i>?</i>מי כתב את השם הזה?</button>
        <button role="menuitem" disabled={busy || !canPending} onClick={() => { setMenu(null); void pending(n.id) }}><i>↺</i>החזר לממתין</button>
      </div>
    )
  })()

  // חלונות: מיזוג, דחייה, הוספת דור
  const dlgEl = dlg && (() => {
    if (dlg.kind === 'merge') {
      const ms = dlg.ids.map(id => byId.get(id)).filter((k): k is NewTreeNode => !!k)
      const k = ms.reduce((s, n) => s + counts(n.id).children, 0)
      const g = ms.reduce((s, n) => s + counts(n.id).grand, 0)
      const st = stOf(mergedStatus(ms.map(n => n.status)))
      const sugs = cleanNameSuggestions(ms.map(n => n.name))
      const remove = (id: string) => {
        const ids = dlg.ids.filter(x => x !== id)
        if (merge) { const nx = new Set(merge.ids); nx.delete(id); setMerge({ ...merge, ids: nx }) }
        if (dlg.keepId === id) setDlg({ ...dlg, ids, keepId: ids[0], name: byId.get(ids[0])?.name ?? '' })
        else setDlg({ ...dlg, ids })
      }
      return (
        <>
          <h2 id="dlg-t">מיזוג {ms.length} רשומות לאדם אחד</h2>
          <p className="sub">בחרו איזה שם נשאר. אפשר גם לתקן אותו.</p>
          {ms.some(n => n.status === 'rejected') && <p className="warn">אחת הרשומות נדחתה. אחרי המיזוג הסטטוס יהיה: {ST[st]}.</p>}
          <div className="opts" role="radiogroup" aria-label="השם שנשאר">
            {ms.map(n => (
              <label key={n.id} className={`opt${n.id === dlg.keepId ? ' on' : ''}`}>
                <input type="radio" name="keep" checked={n.id === dlg.keepId} disabled={busy}
                  onChange={() => setDlg({ ...dlg, keepId: n.id, name: n.name })} />
                <span><bdi className={`t-${stOf(n.status)}`}>{n.name}</bdi><small>{ST[stOf(n.status)]} · {countTxt(n.id)}</small></span>
                <button type="button" className="rm" aria-label={`הוצא מהמיזוג: ${n.name}`} disabled={busy || ms.length <= 2}
                  onClick={e => { e.preventDefault(); remove(n.id) }}>×</button>
              </label>
            ))}
          </div>
          <div className="field">
            <label htmlFor="mname">השם שיישמר</label>
            <input id="mname" value={dlg.name} maxLength={150} disabled={busy} autoFocus
              onFocus={e => { const v = e.currentTarget.value.length; e.currentTarget.setSelectionRange(v, v) }}
              onChange={e => setDlg({ ...dlg, name: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') void doMerge() }} />
            {sugs.length > 0 && (
              <div className="chips" aria-label="הצעות לשם נקי">
                {sugs.map(s => <button key={s} type="button" className={dlg.name === s ? 'on' : ''} onClick={() => { setDlg({ ...dlg, name: s }); document.getElementById('mname')?.focus() }}>{s}</button>)}
              </div>
            )}
          </div>
          <ul className="sum">
            <li><b className="num">{fmt(k)}</b> ילדים ו-<b className="num">{fmt(g)}</b> נכדים עוברים אל השם שנשאר.</li>
            <li><b className="num">{ms.length - 1}</b> רשומות נמחקות מהעץ. המשפחות שנרשמו תחתן עוברות איתן.</li>
            <li>אחרי המיזוג: <span className={`chip c-${st}`}>{ST[st]}</span></li>
          </ul>
          <div className="foot">
            <button className="btn pri" disabled={busy || ms.length < 2} onClick={() => void doMerge()}>{busy ? 'ממזג…' : 'מזג לשם אחד ←'}</button>
            <button className="btn" disabled={busy} onClick={() => setDlg(null)}>ביטול</button>
          </div>
        </>
      )
    }
    const n = byId.get(dlg.id)
    if (!n) return null
    if (dlg.kind === 'reject') {
      const d = descendantCount(nodes, n.id)
      return (
        <>
          <h2 id="dlg-t">לדחות את {shortName(n.name)}?</h2>
          <p className="sub">{d ? `גם ${fmt(d)} צאצאים שתחתיו ייפסלו.` : 'אין לו צאצאים בעץ.'} המשפחות שנרשמו תחתיו יראו את הסיבה בכניסה.</p>
          <div className="field">
            <label htmlFor="rr">סיבת הדחייה (חובה)</label>
            <textarea id="rr" maxLength={500} autoFocus placeholder="למשל: כפילות של רבי מאיר ורשנר" value={dlg.reason}
              onChange={e => setDlg({ ...dlg, reason: e.target.value })} />
          </div>
          <div className="foot" style={{ marginTop: 'var(--s4)' }}>
            <button className="btn danger" disabled={busy || !dlg.reason.trim()} onClick={() => void reject(n.id, dlg.reason.trim())}>
              {busy ? 'דוחה…' : `דחה${d ? ' ואת כל צאצאיו' : ''}`}
            </button>
            <button className="btn" disabled={busy} onClick={() => setDlg(null)}>ביטול</button>
          </div>
        </>
      )
    }
    return (
      <>
        <h2 id="dlg-t">דור חדש מתחת ל{shortName(n.name)}</h2>
        <p className="sub">דור {n.generation + 1}. אחרי ההוספה יוצגו המשפחות שכתבו את השם הזה.</p>
        <div className="field">
          <label htmlFor="an">השם המלא</label>
          <input id="an" autoFocus placeholder="רבי משה ומרת שרה כהן" maxLength={150} value={dlg.name} disabled={busy}
            onChange={e => setDlg({ ...dlg, name: e.target.value, similar: undefined, existing: undefined })}
            onKeyDown={e => { if (e.key === 'Enter') void saveChild() }} />
          <div className="chips" role="radiogroup" aria-label="קרבה">
            {(['בן', 'חתן'] as const).map(r => (
              <button key={r} type="button" role="radio" aria-checked={dlg.relation === r} className={dlg.relation === r ? 'on' : ''}
                onClick={() => setDlg({ ...dlg, relation: r })}>{r}</button>
            ))}
          </div>
        </div>
        {dlg.existing ? (
          <p className="warn" style={{ marginTop: 'var(--s3)' }}>כבר קיים תחתיו: <bdi>{dlg.existing.name}</bdi>.{' '}
            <button className="link" onClick={() => { const id = dlg.existing!.id; setDlg(null); pick(id) }}>עבור אליו</button> ואשר אותו, כך לא נוצר כפיל.</p>
        ) : dlg.similar && (
          <p className="warn" style={{ marginTop: 'var(--s3)' }}>כבר קיים שם דומה תחתיו: <bdi>{dlg.similar}</bdi>. לחיצה נוספת תוסיף בכל זאת.</p>
        )}
        <div className="foot" style={{ marginTop: 'var(--s4)' }}>
          <button className="btn pri" disabled={busy || dlg.name.trim().length < 2 || !!dlg.existing} onClick={() => void saveChild()}>{busy ? 'מוסיף…' : 'הוסף ומצא משפחות ←'}</button>
          <button className="btn" disabled={busy} onClick={() => setDlg(null)}>ביטול</button>
        </div>
      </>
    )
  })()

  const mergePar = merge ? byId.get(merge.pid) : null

  return (
    <div className={`lt${merge ? ' merging' : ''}`}>
      <style>{NEW_TREE_CSS}</style>

      <div className="top">
        <div>
          <h1>עץ הדורות</h1>
          <p>בוחרים אדם, רואים מי תחתיו, מאשרים וממזגים כפילויות.</p>
          <div className="quick">עוד:<button className="link" onClick={() => setView('dups')}>כפילויות ומיזוגים ({fmt(allSugs.length)})</button><Link href="/admin/lineage/new-tree/bulk">דחייה מרוכזת של משפחות</Link></div>
        </div>
        <div className="search">
          <input ref={qRef} type="search" autoComplete="off" placeholder="חיפוש לפי שם, גם בכתיב אחר" aria-label="חיפוש אדם לפי שם"
            value={q} onChange={e => { setQ(e.target.value); setHitsOpen(true) }}
            onKeyDown={e => { if (e.key === 'Enter' && hits[0]) { pick(hits[0].id); setQ('') } }} />
          <kbd>/</kbd>
          {hitsOpen && q.trim().length >= 2 && (
            <div className="hits">
              {hits.length ? hits.map((h, i) => (
                <button key={h.id} className={i ? '' : 'on'} onClick={() => { pick(h.id); setQ('') }}>
                  <bdi className={`t-${stOf(h.status)}`}>{h.name}</bdi><small>דור {h.generation} · {ST[stOf(h.status)]}</small>
                </button>
              )) : <div className="empty">לא נמצא שם כזה. נסו חלק מהשם.</div>}
            </div>
          )}
        </div>
      </div>

      {gensBar}

      <div className="work">
        <div style={{ minWidth: 0 }}>{view === 'gen' ? viewGen() : view === 'dups' ? viewDups() : viewPerson()}</div>
        <div className="panel">{panel()}</div>
      </div>

      {merge && (
        <div className="mbar" role="region" aria-label="מיזוג">
          <div>
            <b>מצב מיזוג · <span className="num">{merge.ids.size}</span> נבחרו</b>
            <p>לחיצה על שם מוסיפה או מוציאה · תחת {shortName(mergePar?.name ?? '')}</p>
          </div>
          <div className="tools">
            <button className="btn sm" onClick={() => setMerge(null)}>ביטול</button>
            <button className="btn pri sm" disabled={busy || merge.ids.size < 2} onClick={() => openMergeDialog([...merge.ids])}>בחירת השם ←</button>
          </div>
        </div>
      )}

      {menuEl}

      {dlgEl && (
        <div className="scrim" onClick={e => { if (e.target === e.currentTarget && !busy) setDlg(null) }}>
          <div className="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-t">{dlgEl}</div>
        </div>
      )}

      {approveDlg && (
        <ApproveLineageDialog start={{ nodeId: approveDlg.id }} from="new-tree" initialAccept={approveDlg.accept}
          onClose={() => setApproveDlg(null)}
          onDone={r => { void approved(approveDlg.id, r) }} />
      )}

      {toastS && (
        <div className={`toast${toastS.err ? ' err' : ''}`} role="status">
          <span>{toastS.msg}</span>
          {toastS.undo && (
            <button disabled={busy} onClick={() => { const u = toastS.undo!; setToastS(null); void u() }}>בטל</button>
          )}
        </div>
      )}
    </div>
  )
}
