'use client'

// ─────────────────────────────────────────────────────────────────────────────
// עץ הדורות — מוקאפ v6 שאושר (15.12, "מעולה, תבנה את זה במערכת בדיוק כך").
// פס דורות למעלה ("אתה בדור N"), מספר דור בכל שורה (האב / אתה / ילדים),
// "איפה אני" ו"מצב העץ" מימין, וסרגל פעולות קבוע למטה עם "הבא בתור".
// 🔴 כל דור ושם צבועים לפי הסטטוס: ירוק = מאושר · כתום = ממתין · אדום = נדחה.
//
// הלוגיקה של המערכת נשארה: האישור האחיד (ApproveLineageDialog / approve-unified),
// הצעות המיזוג (lib/lineageKidClusters), המיזוג, הדחייה, דור חדש, "מי כתב" והביטול.
// ─────────────────────────────────────────────────────────────────────────────

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { findSiblingDuplicates } from '@/lib/lineageDupGroups'
import { planNewTreePending, type GenerationStat, type NewTreeNode } from '@/lib/lineageNewTree'
import { planSmartApproval } from '@/lib/lineageSmartApprove'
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
interface Payload { nodes: SlimNode[]; generations: GenerationStat[]; notDup: string[]; fam?: Record<string, number>; regs?: Record<string, Reg[]>; log: LogItem[]; isAdmin?: boolean }
interface Reg { id: string; name: string }
type OpenPref = 'new' | 'here'
interface Sug { key: string; ids: string[]; pid: string; high: boolean; reason: string }
type St = 'ok' | 'wait' | 'no'
type Dlg =
  | { kind: 'merge'; ids: string[]; keepId: string; name: string }
  | { kind: 'reject'; id: string; reason: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'add'; id: string; name: string; relation: 'בן' | 'חתן'; similar?: string; existing?: { id: string; name: string } }
interface Toast { msg: string; err?: boolean; undo?: () => Promise<boolean> }

const fmt = (n: number) => n.toLocaleString('en-US')
const stOf = (s: string | null | undefined): St => (s === 'verified' ? 'ok' : s === 'rejected' ? 'no' : 'wait')
const ST: Record<St, string> = { ok: 'מאושר', wait: 'ממתין', no: 'נדחה' }
const STEP = 40

// שמות: "רבי X ומרת Y" → X / Y, כמו במוקאפ.
const short = (s: string) => s.replace(/ (ואשתו )?ומרת.*$/, '').replace(/ ואשתו .*$/, '').replace(/ "?בעל .*$/, '')
const wifeOf = (s: string) => {
  const a = s.match(/ ואשתו (.*)$/); if (a) return a[1]
  const m = s.match(/ (ומרת .*)$/); if (m) return m[1].replace(/^ו/, '')
  const t = s.match(/ ("?בעל .*)$/); return t ? t[1].replace(/"/g, '') : ''
}
const label = (n: string) => {
  const m = n.match(/"?בעל (ה?[^ "]+(?: [^ "]+)?)/); if (m) return m[1]
  const w = n.match(/^(?:מרת\s+)?(.+?) אשת .* (\S+)$/); if (w) return `${w[1]} ${w[2]}`
  return short(n).replace(/^(מרן|רבי|הרב|ר'|מרת)\s+/, '')
}
// במאגר: son / son_in_law (ומהוספה ידנית: בן / חתן).
const isLaw = (r: string | null | undefined) => r === 'son_in_law' || r === 'חתן'
// 🔴 15.12 (שלמה): בפס הדורות — השם המלא, בלי לקצץ (רק התואר בתחילתו יורד).
const fullLabel = (n: string) => (/החתם סופר/.test(n) && !/ומרת|אשת/.test(n) ? 'החתם סופר' : n.trim().replace(/^(מרן|רבי|הרב)\s+/, ''))
const ancestorsWord = (n: number) => (n === 1 ? 'אב אחד' : `${n} אבות`)

const IC: Record<string, React.ReactNode> = {
  ok: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  no: <path d="M6 6l12 12M18 6L6 18" />,
  mg: <><rect x="3.5" y="3.5" width="11" height="11" rx="2.5" /><rect x="9.5" y="9.5" width="11" height="11" rx="2.5" /></>,
  add: <path d="M12 5v14M5 12h14" />,
  who: <><circle cx="12" cy="12" r="8.5" /><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4" /><circle cx="12" cy="16.8" r=".6" fill="currentColor" /></>,
  nx: <path d="M19 12H5M11 6l-6 6 6 6" />,
  un: <><path d="M4 9h11a5 5 0 0 1 0 10H8" /><path d="M8 5L4 9l4 4" /></>,
}
const Ico = ({ k }: { k: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{IC[k]}</svg>
)
// 🗂️ כרטסת / חלון חדש / אותו חלון (מוקאפ כפתור הכרטסת, כיוון ג).
const CardIco = ({ k }: { k: 'card' | 'new' | 'here' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {k === 'card' ? <><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="11" r="2" /><path d="M6 16c.6-1.4 1.7-2 3-2s2.4.6 3 2M14.5 10h3.5M14.5 13.5h3.5" /></>
      : k === 'new' ? <path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
        : <><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M3 9h18M14 14.5H8M10.5 12l-2.5 2.5 2.5 2.5" /></>}
  </svg>
)
const PREF_KEY = 'lt-card-open'
const cardHref = (id: string) => `/admin/beneficiaries/${id}`

function when(iso: string) {
  if (Date.now() - Date.parse(iso) < 60_000) return 'עכשיו'
  return new Date(iso).toLocaleString('he-IL', { timeZone: 'Asia/Jerusalem', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
}
const todayKey = () => `lt-today-${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })}`

export default function NewTreePage() {
  const [data, setData] = useState<Payload | null>(null)
  const [error, setError] = useState('')
  const [selId, setSelId] = useState<string | null>(null)
  const [view, setView] = useState<'person' | 'gen' | 'dups'>('person')
  // 🔴 15.12 (שלמה): ילדים שנדחו מוסתרים כברירת מחדל ונספרים בנפרד ("10 ילדים · 47 נדחו").
  const [showRejKids, setShowRejKids] = useState(false)
  const [dupLevel, setDupLevel] = useState<'all' | 'high' | 'mid'>('all')
  const [dupGen, setDupGen] = useState(0)
  const [more, setMore] = useState(STEP)
  const [gen, setGen] = useState(1)
  const [navTab, setNavTab] = useState<'route' | 'tree'>('route')
  const [treeRoot, setTreeRoot] = useState<string | null>(null)
  const [onlyPend, setOnlyPend] = useState(false)
  const [auto, setAuto] = useState(true)
  const [today, setToday] = useState(0)
  const [merge, setMerge] = useState<{ pid: string; ids: Set<string> } | null>(null)
  const [flash, setFlash] = useState<Set<string>>(new Set())
  const [toastS, setToastS] = useState<Toast | null>(null)
  const [busy, setBusy] = useState(false)
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [dlg, setDlg] = useState<Dlg | null>(null)
  const [approveDlg, setApproveDlg] = useState<{ id: string; accept: string[] } | null>(null)
  const [cands, setCands] = useState<{ forId: string; list: Cand[]; sel: Set<string>; loading: boolean; progress: string } | null>(null)
  const [q, setQ] = useState('')
  const [hitsOpen, setHitsOpen] = useState(false)
  // 🗂️ (15.12) "לפתוח את הכרטסת בחלון חדש או כאן?" + בחירה זכורה.
  const [cardAsk, setCardAsk] = useState<{ who: string; list: Reg[]; sel: string; remember: boolean } | null>(null)
  const [openPref, setOpenPref] = useState<OpenPref | null>(null)
  const qRef = useRef<HTMLInputElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const advanceFrom = useRef<string | null>(null)
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {})

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const focus = sp.get('focus')
    const t = Number(localStorage.getItem(todayKey()) ?? 0) || 0
    const a = localStorage.getItem('lt-auto') !== '0'
    const op = localStorage.getItem(PREF_KEY)
    void Promise.resolve().then(() => {
      if (sp.get('view') === 'dups') setView('dups')
      if (focus) setSelId(focus)
      setToday(t); setAuto(a)
      if (op === 'new' || op === 'here') setOpenPref(op)
    })
  }, [])

  const toast = useCallback((msg: string, opts: { err?: boolean; undo?: () => Promise<boolean> } = {}) => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToastS({ msg, ...opts })
    toastTimer.current = setTimeout(() => setToastS(null), 6000)
  }, [])
  const flashIds = (ids: string[]) => { setFlash(new Set(ids)); setTimeout(() => setFlash(new Set()), 1300) }
  const bumpToday = (n: number) => setToday(t => { const v = t + n; try { localStorage.setItem(todayKey(), String(v)) } catch { /* */ } return v })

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
  const fam = useMemo(() => data?.fam ?? {}, [data])
  const kidsOf = useMemo(() => {
    const m = new Map<string, NewTreeNode[]>()
    for (const n of nodes) if (n.parent_id) { const a = m.get(n.parent_id); if (a) a.push(n); else m.set(n.parent_id, [n]) }
    for (const [pid, a] of m) {
      const pn = byId.get(pid)?.name ?? ''
      // נדחים בסוף — הם לא חלק מהשושלת הפעילה.
      a.sort((x, y) => Number(x.status === 'rejected') - Number(y.status === 'rejected')
        || kidSortKey(x.name, pn).localeCompare(kidSortKey(y.name, pn), 'he'))
    }
    return m
  }, [nodes, byId])
  const byGen = useMemo(() => {
    const m = new Map<number, NewTreeNode[]>()
    for (const n of nodes) { const a = m.get(n.generation); if (a) a.push(n); else m.set(n.generation, [n]) }
    return m
  }, [nodes])
  const notDup = useMemo(() => new Set(data?.notDup ?? []), [data])
  const rootId = useMemo(() => [...nodes].sort((a, b) => a.generation - b.generation).find(n => !n.parent_id)?.id ?? null, [nodes])
  const maxGen = useMemo(() => Math.max(1, ...nodes.map(n => n.generation)), [nodes])

  // סדר עומק (DFS) — לצאצאים, לממתינים מתחת ול"הבא בתור".
  const idx = useMemo(() => {
    const order: NewTreeNode[] = []
    const pos = new Map<string, number>()
    const desc = new Map<string, number>(), pend = new Map<string, number>(), famT = new Map<string, number>()
    if (!rootId) return { order, pos, desc, pend, famT }
    const stack = [byId.get(rootId)!]
    const seen = new Set<string>()
    while (stack.length) {
      const n = stack.pop()!
      if (seen.has(n.id)) continue
      seen.add(n.id); pos.set(n.id, order.length); order.push(n)
      const ks = kidsOf.get(n.id) ?? []
      for (let i = ks.length - 1; i >= 0; i--) stack.push(ks[i])
    }
    for (let i = order.length - 1; i >= 0; i--) {
      const n = order[i]
      desc.set(n.id, desc.get(n.id) ?? 0); pend.set(n.id, pend.get(n.id) ?? 0)
      famT.set(n.id, (famT.get(n.id) ?? 0) + (fam[n.id] ?? 0))
      if (n.parent_id && pos.has(n.parent_id)) {
        const p = n.parent_id
        desc.set(p, (desc.get(p) ?? 0) + (desc.get(n.id) ?? 0) + 1)
        pend.set(p, (pend.get(p) ?? 0) + (pend.get(n.id) ?? 0) + (n.status === 'pending' ? 1 : 0))
        famT.set(p, (famT.get(p) ?? 0) + (famT.get(n.id) ?? 0))
      }
    }
    return { order, pos, desc, pend, famT }
  }, [rootId, byId, kidsOf, fam])

  const subGen = useCallback((id: string) => {
    const t: number[] = [], o: number[] = [], r: number[] = []
    const p = idx.pos.get(id)
    if (p === undefined) return { t, o, r }
    const end = p + (idx.desc.get(id) ?? 0)
    for (let k = p; k <= end; k++) {
      const x = idx.order[k]; const g = x.generation
      t[g] = (t[g] ?? 0) + 1
      if (x.status === 'verified') o[g] = (o[g] ?? 0) + 1
      if (x.status === 'rejected') r[g] = (r[g] ?? 0) + 1
    }
    return { t, o, r }
  }, [idx])
  const firstAt = useCallback((id: string, g: number) => {
    const p = idx.pos.get(id)
    if (p === undefined) return null
    const end = p + (idx.desc.get(id) ?? 0)
    let any: string | null = null
    for (let k = p; k <= end; k++) {
      const x = idx.order[k]
      if (x.generation !== g) continue
      if (x.status === 'pending') return x.id
      any ??= x.id
    }
    return any
  }, [idx])
  const nextPending = useCallback((from: string) => {
    const L = idx.order.length
    const p = idx.pos.get(from) ?? 0
    for (let k = 1; k <= L; k++) { const x = idx.order[(p + k) % L]; if (x.status === 'pending') return x.id }
    return null
  }, [idx])

  const curId = selId && byId.has(selId) ? selId : rootId
  const cur = curId ? byId.get(curId) ?? null : null
  const path = useMemo(() => {
    const out: NewTreeNode[] = []
    const seen = new Set<string>()
    for (let n = cur; n && !seen.has(n.id); n = n.parent_id ? byId.get(n.parent_id) ?? null : null) { out.unshift(n); seen.add(n.id) }
    return out
  }, [cur, byId])

  // ── הצעות מיזוג לכל אב ──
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
  const sugOf = useMemo(() => {
    const m = new Map<string, Sug>()
    for (const list of sugByParent.values()) for (const s of list) for (const id of s.ids) m.set(id, s)
    return m
  }, [sugByParent])
  const allSugs = useMemo(() => [...sugByParent.values()].flat()
    .map(c => ({ ...c, gen: (byId.get(c.pid)?.generation ?? 0) + 1 }))
    .sort((a, b) => a.gen - b.gen || (byId.get(a.pid)?.name ?? '').localeCompare(byId.get(b.pid)?.name ?? '', 'he')), [sugByParent, byId])

  const isAdmin = !!data?.isAdmin
  const plan = useMemo(() => (cur ? planSmartApproval(nodes, cur.id, notDup, { isAdmin }) : null), [nodes, cur, notDup, isAdmin])

  const hits = useMemo(() => {
    const s = q.trim()
    if (s.length < 2) return []
    const match = nameMatcher(s)
    const exact: NewTreeNode[] = [], fuzzy: NewTreeNode[] = []
    for (const n of nodes) {
      if (n.name.includes(s)) { exact.push(n); if (exact.length >= 12) break }
      else if (fuzzy.length < 12 && match(n.name)) fuzzy.push(n)
    }
    return [...exact, ...fuzzy].slice(0, 12)
  }, [q, nodes])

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
    setSelId(id); setView('person'); setHitsOpen(false); setMenu(null)
    setCands(c => (c && c.forId === id ? c : null))
    try { history.replaceState(null, '', `?focus=${encodeURIComponent(id)}`) } catch { /* */ }
  }

  // אחרי אישור/דחייה עם "מעבר אוטומטי": לממתין הבא בסדר העץ.
  useEffect(() => {
    const from = advanceFrom.current
    if (!from || !data) return
    advanceFrom.current = null
    const nx = nextPending(from)
    if (!nx) return
    const t = setTimeout(() => pick(nx), 450)
    return () => clearTimeout(t)
  }, [data, nextPending])

  // אישור של דור אחד בלי כפילויות — מיד. כל השאר — החלונית האחידה.
  async function approve(id: string) {
    const n = byId.get(id)
    if (!n) return
    const p = planSmartApproval(nodes, id, notDup, { isAdmin })
    const simple = n.status === 'pending' && p.steps.length === 1 && !p.merges.length && !p.rejected.length
    if (!simple) { setApproveDlg({ id, accept: [] }); return }
    setBusy(true)
    try {
      const r = await fetch('/api/admin/lineage/approve-unified', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId: id, acceptMerges: [], from: 'new-tree' }),
      })
      const j = await r.json().catch(() => null)
      setBusy(false)
      if (!r.ok) {
        if (j?.code === 'already') { toast('כבר מאושר'); await load(); return }
        setApproveDlg({ id, accept: [] }); return
      }
      await approved(id, j as ApproveResult)
    } catch { setBusy(false); setApproveDlg({ id, accept: [] }) }
  }
  // 🔓 17.12 (שלמה): "אשר" גם על דור שנדחה (גם אוטומטית) או שאב בשרשרת שלו נדחה.
  // מבטלים את הדחיות בשרשרת מלמעלה למטה (= "החזר לממתין", שמחזיר גם את המשפחות
  // שנפסלו איתן), ואז פותחים את חלונית האישור הרגילה — שמחשבת מחדש בשרת.
  async function approveAny(id: string) {
    const n = byId.get(id)
    if (!n) return
    const p = planSmartApproval(nodes, id, notDup, { isAdmin })
    const rej = p.rejected.length ? p.rejected : n.status === 'rejected' ? [{ id: n.id, name: n.name }] : []
    if (!rej.length) { void approve(id); return }
    const top = byId.get(rej[0].id)
    const who = rej[0].id === id ? short(n.name) : `${short(rej[0].name)} (אב בשרשרת)`
    if (!window.confirm(`${who} נדחה${top?.rejection_reason ? `: ${top.rejection_reason}` : ''}.\nלבטל את הדחייה ולאשר?`)) return
    setBusy(true)
    try {
      for (const r of rej) {
        const res = await fetch('/api/admin/lineage/new-tree', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'pending', nodeId: r.id }),
        })
        // 409 "כבר ממתין" — חזר כבר עם דור שמעליו. כל שגיאה אחרת עוצרת.
        if (!res.ok && res.status !== 409) {
          const j = await res.json().catch(() => null) as { error?: string } | null
          toast(j?.error ?? 'ביטול הדחייה נכשל', { err: true }); await load(); return
        }
      }
    } catch { toast('שגיאת רשת', { err: true }); return } finally { setBusy(false) }
    await load()
    setApproveDlg({ id, accept: [] })
  }
  async function approved(id: string, r: ApproveResult) {
    setApproveDlg(null)
    if (r.already) { toast('כבר מאושר'); return }
    const self = r.selfId ?? id
    if (r.selfId && id === curId) setSelId(r.selfId)
    bumpToday(Math.max(r.ids?.length ?? 0, 1))
    if (auto) advanceFrom.current = self
    await load(); flashIds([self, ...(r.ids ?? [])])
    toast(`✓ ${approveSummary(r, short(byId.get(id)?.name ?? ''))}`,
      r.batchId ? { undo: undoWith({ action: 'undo', batchId: r.batchId }) } : {})
  }
  async function reject(id: string, reason: string) {
    const n = byId.get(id)
    if (!n || !reason.trim()) return
    const j = await post({ action: 'reject', nodeId: id, reason }) as { ids?: string[] } | null
    if (!j) return
    setDlg(null)
    if (auto) advanceFrom.current = id
    await load()
    const d = Math.max((j.ids?.length ?? 1) - 1, 0)
    toast(`נדחה ${short(n.name)}${d ? ` ו-${fmt(d)} צאצאים` : ''}`)
  }
  async function saveName() {
    if (!dlg || dlg.kind !== 'rename' || busy) return
    const { id } = dlg
    const name = dlg.name.trim().replace(/\s+/g, ' ')
    if (name.length < 2 || name === byId.get(id)?.name) return
    setBusy(true)
    const r = await fetch('/api/admin/lineage', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, name }),
    }).catch(() => null)
    const j = await r?.json().catch(() => null)
    setBusy(false)
    if (!r || !r.ok) { toast(j?.error ?? 'שמירת השם נכשלה', { err: true }); return }
    setDlg(null)
    await load(); flashIds([id])
    toast(`השם עודכן: ${short(name)}`)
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
    toast(j.keptProtected ? `${short(n.name)} חזר לממתין. ${j.keptProtected} דורות מהקובץ המאושר נשארו מאושרים` : `${short(n.name)} חזר לממתין`)
  }

  function startMerge(pid: string, ids: string[] = []) { setMerge({ pid, ids: new Set(ids) }); setMenu(null) }
  function toggleMark(id: string) {
    const n = byId.get(id)
    if (!n?.parent_id) return
    if (!merge) { startMerge(n.parent_id, [id]); toast('מצב מיזוג: לחצו על עוד אחים מאותו אב'); return }
    if (n.parent_id !== merge.pid) { toast('ממזגים רק אחים תחת אותו אב', { err: true }); return }
    const ids = new Set(merge.ids)
    if (ids.has(id)) ids.delete(id); else ids.add(id)
    if (!ids.size) { setMerge(null); return }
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
    const def = [...ms].sort((a, b) => Number(b.status !== 'rejected') - Number(a.status !== 'rejected')
      || (kidsOf.get(b.id)?.length ?? 0) - (kidsOf.get(a.id)?.length ?? 0))[0]
    setMenu(null)
    setDlg({ kind: 'merge', ids: ms.map(m => m.id), keepId: def.id, name: def.name })
  }
  async function doMerge() {
    if (!dlg || dlg.kind !== 'merge') return
    const name = dlg.name.trim()
    if (name.length < 2) { toast('השם קצר מדי', { err: true }); return }
    const { ids, keepId } = dlg
    const j = await post({ keepId, mergeIds: ids.filter(x => x !== keepId), finalName: name, cascadeUp: false, statusRule: 'any-verified' }, '/api/admin/lineage/merge') as { batchId?: string } | null
    if (!j) return
    setDlg(null); setMerge(null)
    if (curId && ids.includes(curId) && curId !== keepId) setSelId(keepId)
    await load(); flashIds([keepId])
    toast(`⧉ ${ids.length} רשומות מוזגו ל"${short(name)}"`,
      j.batchId ? { undo: undoWith({ batchId: j.batchId }, '/api/admin/lineage/merge/undo') } : {})
  }
  async function saveChild() {
    if (!dlg || dlg.kind !== 'add') return
    const name = dlg.name.trim()
    if (name.length < 2) return
    if (!dlg.similar) {
      const pn = byId.get(dlg.id)?.name ?? ''
      const sk = nameSkeleton(name, pn)
      const sim = (kidsOf.get(dlg.id) ?? []).find(k => { const r = nameSimilarity(sk, nameSkeleton(k.name, pn)); return r.shared >= 2 && r.ratio >= 0.6 })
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
  const canAddUnder = (n: NewTreeNode) => n.status === 'verified' && n.generation + 1 > 5
  const addWhy = (n: NewTreeNode) => (canAddUnder(n) ? 'הוסף דור מתחתיו' : n.generation + 1 <= 5 ? 'דורות 2–5 נקבעים בקובץ המאושר' : 'מוסיפים דור רק מתחת לדור מאושר')
  function goNext() { if (!cur) return; const n = nextPending(cur.id); if (n) pick(n); else toast('אין עוד ממתינים בעץ') }

  // ── מקלדת ──
  useEffect(() => {
    keyRef.current = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (cardAsk) setCardAsk(null)
        else if (dlg) { if (!busy) setDlg(null) } else if (cands) setCands(null); else if (menu) setMenu(null); else if (merge) setMerge(null)
        setHitsOpen(false)
        return
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const tag = (document.activeElement?.tagName ?? '').toUpperCase()
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || dlg || approveDlg || cands || cardAsk) return
      if (e.key === '/') { e.preventDefault(); qRef.current?.focus(); return }
      if (!cur || view !== 'person' || busy) return
      const sibs = cur.parent_id ? kidsOf.get(cur.parent_id) ?? [cur] : [cur]
      const k = sibs.findIndex(s => s.id === cur.id)
      const kids = kidsOf.get(cur.id) ?? []
      if (e.key === 'ArrowLeft' && k < sibs.length - 1) pick(sibs[k + 1].id)
      else if (e.key === 'ArrowRight' && k > 0) pick(sibs[k - 1].id)
      else if (e.key === 'ArrowUp' && cur.parent_id) pick(cur.parent_id)
      else if (e.key === 'ArrowDown' && kids.length) pick(kids[0].id)
      else if (e.code === 'KeyN') goNext()
      else if (e.code === 'KeyA' && cur.status !== 'verified') void approveAny(cur.id)
      else if (e.code === 'KeyD' && cur.status !== 'rejected') setDlg({ kind: 'reject', id: cur.id, reason: '' })
      else if (e.code === 'KeyM' && cur.parent_id) toggleMark(cur.id)
      else if (e.code === 'KeyW' && cur.parent_id) void loadCands(cur.id)
      else if (e.code === 'KeyU' && cur.status !== 'pending') void pending(cur.id)
      else return
      e.preventDefault()
    }
  })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true) }
  }, [menu])

  // ── קווי החיבור (אב → אתה → ילדים), צבועים לפי סטטוס ──
  useEffect(() => {
    const draw = () => {
      const svg = svgRef.current, stg = stageRef.current
      if (!svg || !stg) return
      const st = stg.getBoundingClientRect()
      const C = (el: Element, bottom: boolean): [number, number] => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2 - st.left, (bottom ? r.bottom : r.top) - st.top] }
      let p = ''
      const par = stg.querySelector('.cd.par'), me = stg.querySelector('.cd.me')
      if (par && me) {
        const [a, b] = C(par, true), [x, y] = C(me, false); const m = b + (y - b) / 2
        p += `<path d="M${a},${b} V${m} H${x} V${y}" stroke="#14213D" stroke-width="2.2" fill="none" stroke-linejoin="round"/>`
      }
      const ks = [...stg.querySelectorAll('.kids .cd')]
      if (me && ks.length) {
        const [a, b] = C(me, true)
        const firstTop = Math.min(...ks.map(k => C(k, false)[1])); const by = firstTop - 12
        const row1 = ks.filter(k => Math.abs(C(k, false)[1] - firstTop) < 4); const xs = row1.map(k => C(k, false)[0])
        p += `<path d="M${a},${b} V${by}" stroke="#14213D" stroke-width="2.2" fill="none"/>`
        p += `<path d="M${Math.min(...xs, a)},${by} H${Math.max(...xs, a)}" stroke="#DCD3C1" stroke-width="2" fill="none" stroke-linecap="round"/>`
        for (const k of row1) {
          const [x, y] = C(k, false)
          const s = k.classList.contains('s-ok') ? '#2E7048' : k.classList.contains('s-no') ? '#B0352B' : '#B07800'
          p += `<path d="M${x},${by} V${y}" stroke="${s}" stroke-width="2" fill="none"/>`
        }
        p += `<circle cx="${a}" cy="${by}" r="3.5" fill="#14213D"/>`
      }
      svg.innerHTML = p
    }
    const raf = requestAnimationFrame(draw)
    window.addEventListener('resize', draw)
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', draw) }
  })

  if (error) return <div className="lt"><style>{NEW_TREE_CSS}</style><div className="top"><h1>עץ הדורות</h1></div><p className="reason" role="alert">{error}</p></div>
  if (!data || !cur || !plan) return <div className="lt"><style>{NEW_TREE_CSS}</style><div className="top"><h1>עץ הדורות</h1><span className="note">טוען את העץ…</span></div></div>

  // ── רכיבים ──
  // 🔴 15.12: ספירת ילדים = רק מי שלא נדחה. הנדחים נספרים בנפרד.
  const kidsN = (id: string) => (kidsOf.get(id) ?? []).filter(x => x.status !== 'rejected').length
  const ctxOpen = (e: React.MouseEvent, id: string) => { e.preventDefault(); setMenu({ id, x: e.clientX, y: e.clientY }) }

  // ── 🗂️ כפתור הכרטסת (כיוון ג): רק ליד מי שיש לו משפחה רשומה עם כרטסת פעילה ──
  const regsOf = (id: string) => data.regs?.[id] ?? []
  const openCard = (benId: string, where: OpenPref) => {
    if (where === 'new') window.open(cardHref(benId), '_blank', 'noopener')
    else window.location.assign(cardHref(benId))
  }
  const kbClick = (e: React.MouseEvent<HTMLAnchorElement>, n: NewTreeNode) => {
    e.stopPropagation()
    // Ctrl/Shift/Cmd+לחיצה: הדפדפן פותח חלון חדש בעצמו, בלי השאלה.
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    e.preventDefault()
    const list = regsOf(n.id)
    if (list.length === 1 && openPref) { openCard(list[0].id, openPref); return }
    setCardAsk({ who: short(n.name), list, sel: list[0].id, remember: false })
  }
  const kb = (n: NewTreeNode, where: 'card' | 'me' | 'chip') => {
    const list = regsOf(n.id)
    if (!list.length) return null
    const many = list.length > 1
    const common = {
      href: cardHref(list[0].id),
      onClick: (e: React.MouseEvent<HTMLAnchorElement>) => kbClick(e, n),
      onContextMenu: (e: React.MouseEvent) => e.stopPropagation(),
      onKeyDown: (e: React.KeyboardEvent) => e.stopPropagation(),
      'aria-label': `פתיחת הכרטסת של ${short(n.name)}`,
    }
    // 🔴 17.12 — המשפחות כאן הן אלה ש*רשומות תחתיו* (lineage_node_id = הצומת הזה):
    // הנרשם הוא דור אחד מתחתיו, לרוב בנו. בלי השם זה נראה כאילו הכפתור פותח "משפחה אחרת".
    const below = `דור ${n.generation + 1}`
    const title = many ? `${list.length} משפחות רשומות תחתיו (${below})` : `משפחת ${list[0].name} · רשומה תחתיו (${below})`
    if (where === 'chip') return <a className="kb kb-cc" {...common} title={title}>רשום{many ? ` · ${list.length}` : ''}</a>
    return (
      <a className="kb kb-c" {...common} title={title}>
        <CardIco k="card" />
        <span>{many ? `${list.length} משפחות רשומות תחתיו` : `משפחת ${list[0].name} · רשומה תחתיו`}</span>
        <span className="go">{where === 'me' ? 'פתיחה ←' : 'כרטסת ←'}</span>
      </a>
    )
  }
  const card = (n: NewTreeNode, cls = '') => {
    const s = stOf(n.status)
    const law = isLaw(n.relation)
    const w = wifeOf(n.name)
    const sug = sugOf.get(n.id)
    const pn = idx.pend.get(n.id) ?? 0
    const c = ['cd', `s-${s}`, cls, onlyPend && n.status === 'verified' ? 'dim' : '', merge?.ids.has(n.id) ? 'mk' : '', flash.has(n.id) ? 'flash' : ''].filter(Boolean).join(' ')
    return (
      <div key={n.id} className={c} role="button" tabIndex={0} aria-label={n.name}
        onClick={() => !busy && rowClick(n.id)} onContextMenu={e => ctxOpen(e, n.id)}
        onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); if (!busy) rowClick(n.id) } }}>
        <span className="hd">
          <span className={`dot s-${s}`} title={ST[s]} />
          {n.parent_id && <span className={`rel${law ? ' l' : ''}`}>{law ? 'חתן' : 'בן'}</span>}
          {sug && <button type="button" className="dp" title="ייתכן שזה אותו אדם כמו אח אחר"
            onClick={e => { e.stopPropagation(); startMerge(sug.pid, sug.ids); openMergeDialog(sug.ids) }}>⧉ כפילות?</button>}
        </span>
        <span className="nm"><bdi>{short(n.name)}</bdi></span>
        {w && <span className="wf"><bdi>{w}</bdi></span>}
        <span className="ft"><span><b className="num">{fmt(kidsN(n.id))}</b> ילדים</span>{pn > 0 && <i className="num">{fmt(pn)} ממתינים</i>}</span>
        {kb(n, 'card')}
      </div>
    )
  }
  const chipBtn = (n: NewTreeNode, cls = '') => {
    const inner = (
      <button key={n.id} className={[regsOf(n.id).length ? 'chp' : cls, merge?.ids.has(n.id) ? 'mk' : ''].filter(Boolean).join(' ')}
        onClick={() => !busy && rowClick(n.id)} onContextMenu={e => ctxOpen(e, n.id)}>
        <span className={`dot s-${stOf(n.status)}`} /><bdi className={`t-${stOf(n.status)}`}>{label(n.name)}</bdi>
      </button>
    )
    if (!regsOf(n.id).length) return inner
    return <span key={n.id} className={`cg${cls ? ` ${cls}` : ''}`}>{inner}{kb(n, 'chip')}</span>
  }

  // שורת אדם (מסך הכפילויות)
  const row = (n: NewTreeNode) => {
    const s = stOf(n.status)
    const mk = !!merge && merge.ids.has(n.id)
    return (
      <div key={n.id} className={['row', mk ? 'mk' : '', flash.has(n.id) ? 'flash' : ''].filter(Boolean).join(' ')} role="button" tabIndex={0}
        onClick={() => !busy && rowClick(n.id)} onContextMenu={e => ctxOpen(e, n.id)}
        onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); if (!busy) rowClick(n.id) } }}>
        <span className="mark"><span className={`dot s-${s}`} /></span>
        <span className="nm"><bdi className={`t-${s}`}>{n.name}</bdi><small><b className="num">{fmt(kidsN(n.id))}</b> ילדים</small></span>
        <span className={`chip c-${s}`}>{ST[s]}</span>
        <button className="more" aria-label={`פעולות על ${short(n.name)}`}
          onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu({ id: n.id, x: r.right, y: r.bottom + 4 }) }}>⋯</button>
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
      <div className="rows">{c.ids.map(id => byId.get(id)).filter((k): k is NewTreeNode => !!k).map(row)}</div>
      <div className="acts">
        <button className="btn pri sm" disabled={busy} onClick={() => { startMerge(c.pid, c.ids); openMergeDialog(c.ids) }}>מזג אותם ←</button>
        <button className="btn sm" disabled={busy} onClick={() => { startMerge(c.pid, c.ids); toast('הוסיפו או הוציאו שמות בלחיצה') }}>לבחור ידנית</button>
        <button className="btn sm" disabled={busy} onClick={() => void dismiss(c.ids)}>לא אותו אדם</button>
      </div>
    </div>
  )

  // ── ניווט: איפה אני / מצב העץ ──
  const navRoute = () => {
    const bg = subGen(cur.id)
    const names = ['ילדים', 'נכדים', 'נינים']
    const down: React.ReactNode[] = []
    for (let g = cur.generation + 1, k = 0; g <= maxGen && bg.t[g]; g++, k++) {
      const t = bg.t[g], p = t - (bg.o[g] ?? 0) - (bg.r[g] ?? 0)
      down.push(
        <li key={`g${g}`} className="st dn" title={`לממתין הראשון בדור ${g}`} onClick={() => { const i = firstAt(cur.id, g); if (i) pick(i) }}>
          <span className="d" /><span className="t"><b>{names[k] ?? `דור ${g}`}</b><small>דור {g}</small></span>
          <span className="n num">{fmt(t)}{p > 0 && <> · <i>{fmt(p)} ממתינים</i></>}</span>
        </li>,
      )
    }
    return (
      <>
        <div className="cap">המסלול מהחתם סופר אליך</div>
        <ol className="rt">
          {path.map((a, k) => {
            const me = a.id === cur.id
            const nx = path[k + 1]
            const w = me || !(nx && nx.status === 'verified')
            const s = stOf(a.status)
            return (
              <li key={a.id} className={`st s-${s}${me ? ' me' : ' past'}${w ? ' w' : ''}`}
                onClick={me ? undefined : () => pick(a.id)} onContextMenu={e => ctxOpen(e, a.id)}>
                <span className="d" />
                <span className="t"><b className={me ? '' : `t-${s}`}><bdi>{me ? short(a.name) : label(a.name)}</bdi></b><small>דור {a.generation} · {me ? `אתה כאן · ${ST[s]}` : ST[s]}</small></span>
              </li>
            )
          })}
          {down}
        </ol>
      </>
    )
  }
  const navTree = () => {
    const r = treeRoot && byId.has(treeRoot) ? byId.get(treeRoot)! : byId.get(rootId!)!
    const isRoot = r.id === rootId
    const bg = subGen(r.id)
    const gens: React.ReactNode[] = []
    for (let g = r.generation + (isRoot ? 0 : 1); g <= maxGen; g++) {
      const t = bg.t[g] ?? 0
      if (!t) continue
      const o = bg.o[g] ?? 0, x = bg.r[g] ?? 0
      gens.push(
        <button key={g} className={`gl${g === cur.generation ? ' here' : ''}`} title={`כל דור ${g} לפי אב`}
          onClick={() => { setGen(g); setMore(STEP); setView('gen') }}>
          <span>דור {g}</span>
          <span className="bar"><i style={{ width: `${(o / t) * 100}%` }} /><u style={{ width: `${(x / t) * 100}%` }} /></span>
          <span className="p num">{Math.round((o / t) * 100)}%</span>
          <small className="num">{fmt(o)} מאושרים מתוך {fmt(t)}{x ? ` · ${fmt(x)} נדחו` : ''}</small>
        </button>,
      )
    }
    const crumbs: NewTreeNode[] = []
    for (let n: NewTreeNode | undefined = r; n; n = n.parent_id ? byId.get(n.parent_id) : undefined) crumbs.unshift(n)
    const mine = new Set(path.map(p => p.id))
    const kids = [...(kidsOf.get(r.id) ?? [])].sort((a, b) => (idx.desc.get(b.id) ?? 0) - (idx.desc.get(a.id) ?? 0))
    return (
      <>
        <div className="cap">{isRoot ? 'כל העץ' : `הענף של ${label(r.name)}`} · מאושרים בכל דור</div>
        {gens}
        <div className="sepl" />
        <div className="crumbs">
          {crumbs.map((c, k) => k < crumbs.length - 1
            ? <span key={c.id} style={{ display: 'contents' }}><button onClick={() => setTreeRoot(c.id)}>{label(c.name)}</button><span>›</span></span>
            : <b key={c.id} style={{ color: 'var(--ink)' }}>{label(c.name)}</b>)}
        </div>
        <div className="cap">הענפים · לחיצה נכנסת פנימה</div>
        {kids.slice(0, 60).map(k => {
          const n = (idx.desc.get(k.id) ?? 0) + 1
          const kb = subGen(k.id)
          const ok = kb.o.reduce((a, v) => a + (v ?? 0), 0)
          return (
            <button key={k.id} className={`br${mine.has(k.id) ? ' mine' : ''}`}
              onClick={() => (kidsN(k.id) ? setTreeRoot(k.id) : pick(k.id))} onContextMenu={e => ctxOpen(e, k.id)}>
              <b className={`t-${stOf(k.status)}`}><bdi>{label(k.name)}</bdi></b><span className="c num">{fmt(n)} נפשות</span>
              <span className="bar"><i style={{ width: `${(ok / n) * 100}%` }} /></span>
            </button>
          )
        })}
        <div className="sepl" />
        <div className="navlinks">
          <Link href="/admin/lineage/new-tree/bulk">דחייה מרוכזת של משפחות ←</Link>
          {data.log.length > 0 && (
            <details className="log">
              <summary>יומן אישורים</summary>
              {data.log.map(l => (
                <div key={l.batchId} className={l.undone ? 'gone' : ''}>
                  {l.by} אישר את <bdi>{short(l.selfName)}</bdi>{l.count > 1 ? ` ועוד ${ancestorsWord(l.count - 1)}` : ''}{(l.merged ?? 0) > 0 ? ` · איחד ${l.merged}` : ''} · {when(l.at)}
                  {l.undone && ' · בוטל'}
                  {l.canUndo && <> · <button className="link" disabled={busy} onClick={() => void undoWith({ action: 'undo', batchId: l.batchId })()}>בטל</button></>}
                </div>
              ))}
            </details>
          )}
        </div>
      </>
    )
  }

  // ── הבמה: תיק האדם ──
  const stagePerson = () => {
    const g = cur.generation
    const par = cur.parent_id ? byId.get(cur.parent_id) ?? null : null
    const gp = par?.parent_id ? byId.get(par.parent_id) ?? null : null
    const uncles = gp ? (kidsOf.get(gp.id) ?? []).filter(x => x.id !== par!.id) : []
    const sibs = par ? kidsOf.get(par.id) ?? [cur] : [cur]
    const k = sibs.findIndex(s => s.id === cur.id)
    const before = sibs.slice(0, k), after = sibs.slice(k + 1)
    const kidsAll = kidsOf.get(cur.id) ?? []
    const kids = kidsAll.filter(x => x.status !== 'rejected')
    const kidsRej = kidsAll.filter(x => x.status === 'rejected')
    const sibsRej = sibs.filter(x => x.status === 'rejected' && x.id !== cur.id).length
    const pc = (a: NewTreeNode[]) => a.filter(i => i.status === 'pending').length
    const bg = subGen(cur.id)
    const s = stOf(cur.status)
    const law = isLaw(cur.relation)
    const w = wifeOf(cur.name)
    const grand = kids.reduce((a, x) => a + kidsN(x.id), 0)
    const upWait = plan.steps.filter(x => x.id !== cur.id).length
    const blocked = plan.rejected.find(r => r.id !== cur.id)
    // 🔴 15.12 (שלמה): עד הדור העמוק ביותר שיש בפועל מתחתיו — בלי "מתוך 12" ובלי עיגולים ריקים.
    let last = g
    for (let i = g + 1; i < bg.t.length; i++) if (bg.t[i]) last = i
    const steps: React.ReactNode[] = []
    for (let i = 1; i <= last; i++) {
      if (i < g) {
        const a = path[i - 1]
        if (!a) { steps.push(<li key={i} className="none"><span className="c">{i}</span><small>—</small></li>); continue }
        const as = stOf(a.status)
        steps.push(
          <li key={i} className={`past s-${as}`} title={`דור ${i} · ${short(a.name)} · ${ST[as]}`} onClick={() => pick(a.id)}>
            <span className="c">{i}</span><small className={`t-${as}`}><bdi>{fullLabel(a.name)}</bdi></small>
          </li>,
        )
      } else if (i === g) {
        steps.push(<li key={i} className={`cur s-${s}`} aria-current="step"><span className="c">{i}</span><small>אתה כאן</small></li>)
      } else {
        const t = bg.t[i] ?? 0
        steps.push(t
          ? <li key={i} className="fut" title={`לממתין הראשון בדור ${i} מתחתיך`} onClick={() => { const x = firstAt(cur.id, i); if (x) pick(x) }}>
            <span className="c">{i}</span><small>{fmt(t)} {i === g + 1 ? 'ילדים' : 'צאצאים'}</small></li>
          : <li key={i} className="none"><span className="c">{i}</span><small>—</small></li>)
      }
    }
    const zone = g === 1 ? 'ראש השושלת' : g <= 5 ? 'מהקובץ המאושר' : 'דור שמאשרים כאן'
    const lvRow = (gen: number, lab: string, mine: boolean, st: St | null, inner: React.ReactNode) => (
      <div className={`lv${mine ? ' mine' : ''}`}>
        <div className="gn"><span className={`gb num${st ? ` s-${st}` : ''}`}>{gen}</span><small>{lab}</small></div>
        <div className="lc">{inner}</div>
      </div>
    )
    const nb = (n: NewTreeNode | undefined, count: number, empty: string) => (n
      ? <div className="nb1"><div className={`stk${count > 1 ? ' more' : ''}`}>{card(n)}</div></div>
      : <div className="nb1 none">{empty}</div>)
    const kidsSt: St | null = kids.length ? (kids.every(x => x.status === 'verified') ? 'ok' : kids.every(x => x.status === 'rejected') ? 'no' : 'wait') : null
    return (
      <>
        <svg className="ln" ref={svgRef} aria-hidden="true" />
        <div className="elev" style={{ ['--gens' as string]: last } as React.CSSProperties}>
          <div className="eh">
            <span className="k">אתה בדור</span><b className="big num">{g}</b>
            <span className="of">{path.length - 1} דורות מתחת לחתם סופר{last > g ? ` · ועוד ${last - g} דורות מתחתיו` : ''}</span>
            <span className="sp" /><span className={`zn${g > 5 ? ' add' : ''}`}>{zone}</span>
          </div>
          <ol className="steps" style={{ maxWidth: last * 120 }}>{steps}</ol>
          {last >= 2 && (
            <div className="zones" style={{ maxWidth: last * 120 }}>
              <span className="z1" style={{ gridColumn: `2/${Math.min(last, 5) + 1}` }}>{last >= 5 ? 'דורות 2–5' : `דורות 2–${last}`} · הקובץ המאושר</span>
              {last >= 6 && <span className="z2" style={{ gridColumn: `6/${last + 1}` }}>{last === 6 ? 'דור 6' : `דורות 6–${last}`} · מאשרים כאן</span>}
            </div>
          )}
        </div>

        {par && lvRow(g - 1, 'האב', false, stOf(par.status), (
          <>
            <div className="lh"><b>האב</b>{uncles.length > 0 && <> · ועוד {fmt(uncles.length)} אחים</>}</div>
            {uncles.length > 0 && (
              <div className="tray up"><span className="n">האחים של האב:</span>{uncles.map(u => chipBtn(u))}</div>
            )}
            <div className="fa">{card(par, 'par')}</div>
          </>
        ))}

        {lvRow(g, 'אתה', true, null, (
          <>
            <div className="lh"><b>{par ? 'אתה והאחים' : 'ראש השושלת'}</b> · {fmt(sibs.length)}{pc(sibs) > 0 && <> · <i>{fmt(pc(sibs))} ממתינים</i></>}</div>
            <div className="sib">
              <button className="arr" aria-label="אח קודם" disabled={k <= 0} onClick={() => k > 0 && pick(sibs[k - 1].id)}>›</button>
              {nb(before[before.length - 1], before.length, 'זה הראשון')}
              <div className={`cd me s-${s}`} aria-current="true" key={cur.id} onContextMenu={e => ctxOpen(e, cur.id)}>
                <span className="badge">אתה כאן · דור {g}</span>
                <span className="hd">{par && <span className={`rel${law ? ' l' : ''}`}>{law ? 'חתן' : 'בן'} של {label(par.name)}</span>}</span>
                <span className="nm"><bdi>{short(cur.name)}</bdi></span>
                {w && <span className="wf"><bdi>{w}</bdi></span>}
                <span className={`stt s-${s}`}><span className={`dot s-${s}`} />{ST[s]}</span>
                <div className="kp">
                  <div><b className="num">{fmt(kids.length)}</b><span>ילדים{kidsRej.length > 0 && <> · {fmt(kidsRej.length)} נדחו</>}</span></div>
                  <div><b className="num">{fmt(grand)}</b><span>נכדים</span></div>
                  <div><b className="num">{fmt(idx.pend.get(cur.id) ?? 0)}</b><span>ממתינים מתחת</span></div>
                  <div><b className="num">{fmt(idx.famT.get(cur.id) ?? 0)}</b><span>משפחות</span></div>
                </div>
                {cur.status === 'rejected'
                  ? <div className="warn">נדחה: {cur.rejection_reason || 'לא נרשמה סיבה'}. כל הצאצאים שתחתיו נפסלו איתו.</div>
                  : blocked ? <div className="warn">אי אפשר לאשר: האב {label(blocked.name)} נדחה. מחזירים אותו לממתין, ואז מאשרים.</div>
                    : cur.status === 'pending' && plan.merges.length > 0 ? <div className="warn">יש כפילות פתוחה בשרשרת. באישור תופיע לבחירה.</div>
                      : cur.status === 'pending' && upWait > 0 ? <div className="warn soft">באישור יתאשרו גם {ancestorsWord(upWait)} שממתינים מעליו.</div>
                        : null}
                {kb(cur, 'me')}
                {flash.has(cur.id) && <span className="burst" />}
              </div>
              {nb(after[0], after.length, 'זה האחרון')}
              <button className="arr" aria-label="אח הבא" disabled={k >= sibs.length - 1} onClick={() => k < sibs.length - 1 && pick(sibs[k + 1].id)}>‹</button>
            </div>
            {sibs.length > 3
              ? <div className="tray"><span className="n">כל האחים ({fmt(sibs.length - sibsRej)}{sibsRej > 0 && <> · {fmt(sibsRej)} נדחו</>}):</span>{sibs.map(x => chipBtn(x, x.id === cur.id ? 'cur' : ''))}</div>
              : <div style={{ height: 20 }} />}
          </>
        ))}

        {lvRow(g + 1, 'ילדים', false, kidsSt, (
          <>
            <div className="lh"><b>הילדים</b> · {fmt(kids.length)}{pc(kids) > 0 && <> · <i>{fmt(pc(kids))} ממתינים</i></>}
              {kidsRej.length > 0 && <> · <button className="btn" onClick={() => setShowRejKids(v => !v)}>{showRejKids ? 'הסתר' : 'הצג'} {fmt(kidsRej.length)} שנדחו</button></>}</div>
            {kids.length || (showRejKids && kidsRej.length)
              ? <div className="kids">{(showRejKids ? kidsAll : kids).map(x => card(x))}</div>
              : <div className="empty">אין ילדים רשומים מתחתיו.
                {canAddUnder(cur) && <><br /><button className="btn" onClick={() => setDlg({ kind: 'add', id: cur.id, name: '', relation: 'בן' })}>+ הוספת דור מתחתיו</button></>}
              </div>}
          </>
        ))}
      </>
    )
  }

  // ── כל הדור, לפי אב ──
  const stageGen = () => {
    const by = new Map<string, NewTreeNode[]>()
    for (const n of byGen.get(gen) ?? []) if (n.parent_id) { const a = by.get(n.parent_id); if (a) a.push(n); else by.set(n.parent_id, [n]) }
    const grps = [...by.entries()].map(([p, ks]) => ({ p, ks, pend: ks.filter(i => i.status === 'pending').length })).sort((a, b) => b.pend - a.pend)
    const st = data.generations.find(x => x.generation === gen)
    return (
      <div className="listv">
        <div className="hd">
          <div><h2>דור {gen} · לפי אב</h2><p>{st ? <><b className="num">{fmt(st.approved)}</b> מאושרים מתוך <b className="num">{fmt(st.total)}</b>. </> : null}האבות עם הכי הרבה ממתינים ראשונים.</p></div>
          <button className="btn pri" onClick={() => setView('person')}>חזרה לעץ</button>
        </div>
        {!grps.length && <div className="empty">אין אנשים בדור {gen}.</div>}
        {grps.slice(0, more).map(x => {
          const p = byId.get(x.p)
          return (
            <div key={x.p} className="grp">
              <h4><button className={`t-${stOf(p?.status)}`} onClick={() => pick(x.p)}>{short(p?.name ?? '')}</button> · {fmt(x.ks.length)} ילדים{x.pend ? ` · ${fmt(x.pend)} ממתינים` : ''}</h4>
              <div className="kc">{x.ks.map(i => (
                <button key={i.id} onClick={() => rowClick(i.id)} onContextMenu={e => ctxOpen(e, i.id)}>
                  <span className={`dot s-${stOf(i.status)}`} /><bdi className={`t-${stOf(i.status)}`}>{short(i.name)}</bdi>
                </button>
              ))}</div>
            </div>
          )
        })}
        {grps.length > more && <button className="btn" onClick={() => setMore(m => m + STEP)}>עוד ({fmt(grps.length - more)} נותרו)</button>}
      </div>
    )
  }

  // ── כפילויות ──
  const stageDups = () => {
    const list = allSugs.filter(c => (dupLevel === 'all' || (dupLevel === 'high') === c.high) && (!dupGen || c.gen === dupGen))
    const gensWith = [...new Set(allSugs.map(c => c.gen))].sort((a, b) => a - b)
    return (
      <div className="listv">
        <div className="hd">
          <div>
            <h2>הצעות מיזוג · {fmt(allSugs.length)}</h2>
            <p>אחים תחת אותו אב שנראים כמו אדם אחד. ממזגים, או מסמנים &quot;לא אותו אדם&quot; (נשמר לתמיד). כדאי להתחיל מהדור הגבוה: מיזוג של אב מאחד גם את הילדים הזהים שמתחתיו.</p>
          </div>
          <button className="btn pri" onClick={() => setView('person')}>חזרה לעץ</button>
        </div>
        <div className="filt">
          {([['all', 'הכול'], ['high', 'דמיון גבוה'], ['mid', 'דמיון בינוני']] as const).map(([k, l]) => (
            <button key={k} className={`btn sm${dupLevel === k ? ' on' : ''}`} onClick={() => { setDupLevel(k); setMore(STEP) }}>{l}</button>
          ))}
          <select aria-label="סינון לפי דור" value={dupGen} onChange={e => { setDupGen(Number(e.target.value)); setMore(STEP) }}>
            <option value={0}>כל הדורות</option>
            {gensWith.map(g => <option key={g} value={g}>דור {g}</option>)}
          </select>
        </div>
        {!list.length && <div className="empty">אין הצעות מיזוג בסינון הזה.</div>}
        {list.slice(0, more).map(c => (
          <div key={c.key}>
            <div className="dupg">דור {c.gen} · תחת <button className="link" onClick={() => pick(c.pid)}><bdi>{short(byId.get(c.pid)?.name ?? '')}</bdi></button></div>
            {sugCard(c)}
          </div>
        ))}
        {list.length > more && <button className="btn" style={{ marginTop: 12 }} onClick={() => setMore(m => m + STEP)}>עוד ({fmt(list.length - more)} נותרו)</button>}
        <div style={{ marginTop: 24 }}><SelfDuplicatesPanel onLocate={id => pick(id)} onFixed={() => { void load() }} /></div>
      </div>
    )
  }

  // ── סרגל הפעולות ──
  const dock = () => {
    const s = cur.status
    const upWait = plan.steps.filter(x => x.id !== cur.id).length
    const blocked = plan.rejected.length > 0
    const canOk = s !== 'verified' && plan.steps.length > 0
    const why = s === 'pending' && blocked ? 'אב בשרשרת נדחה' : ''
    return (
      <div className="dock" role="toolbar" aria-label="פעולות">
        <div className="dctx">
          <span>הפעולות על</span><b className={`t-${stOf(s)}`}><bdi>{short(cur.name)}</bdi></b>
          <span>· דור {cur.generation} · {ST[stOf(s)]}{why && <> · <span className="why">{why}</span></>}</span>
          <span className="sp" />
          <span className="keys"><span><kbd>A</kbd>אשר</span><span><kbd>D</kbd>דחה</span><span><kbd>N</kbd>הבא</span><span><kbd>→ ←</kbd>אחים</span><span><kbd>/</kbd>חיפוש</span></span>
        </div>
        <div className="drow">
          {s !== 'verified' && (
            <button className="db ok" disabled={busy || !canOk} title={blocked || s === 'rejected' ? 'מבטל את הדחייה ומאשר (A)' : 'אשר (A)'} onClick={() => void approveAny(cur.id)}>
              <Ico k="ok" />אשר{upWait > 0 && <small>ועוד {ancestorsWord(upWait)}</small>}
            </button>
          )}
          {s !== 'pending' && (
            <button className="db" disabled={busy || !planNewTreePending(nodes, cur.id).length} title="החזר לממתין (U)" onClick={() => void pending(cur.id)}>
              <Ico k="un" />החזר לממתין
            </button>
          )}
          <button className="db no" disabled={busy || s === 'rejected'} title="דחה (D)" onClick={() => setDlg({ kind: 'reject', id: cur.id, reason: '' })}><Ico k="no" />דחה</button>
          <span className="dsep" />
          <button className="db mg" disabled={busy || !cur.parent_id} title="סמן למיזוג (M)" onClick={() => toggleMark(cur.id)}><Ico k="mg" />מיזוג</button>
          <button className="db add" disabled={busy || !canAddUnder(cur)} title={addWhy(cur)} onClick={() => setDlg({ kind: 'add', id: cur.id, name: '', relation: 'בן' })}><Ico k="add" />דור חדש</button>
          <button className="db who" disabled={busy || !cur.parent_id} title="מי כתב את השם הזה (W)" onClick={() => void loadCands(cur.id)}><Ico k="who" />מי כתב</button>
          <span className="sp" />
          <label className="sw" title="אחרי אישור או דחייה עוברים לבא בתור">
            <input type="checkbox" checked={auto} onChange={e => { setAuto(e.target.checked); try { localStorage.setItem('lt-auto', e.target.checked ? '1' : '0') } catch { /* */ } }} />
            <span className="tr" />מעבר אוטומטי
          </label>
          <button className="db nx" disabled={busy} title="הבא בתור (N)" onClick={goNext}>הבא בתור<Ico k="nx" /></button>
        </div>
      </div>
    )
  }

  // ── תפריט קליק ימני ──
  const menuEl = menu && (() => {
    const n = byId.get(menu.id)
    if (!n) return null
    const p = planSmartApproval(nodes, n.id, notDup, { isAdmin })
    const up = p.steps.filter(x => x.id !== n.id).length
    const canApprove = n.status !== 'verified' && p.steps.length > 0
    const canPending = planNewTreePending(nodes, n.id).length > 0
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
        <div className="ch"><bdi className={`t-${stOf(n.status)}`}>{short(n.name)}</bdi><small>דור {n.generation} · {ST[stOf(n.status)]} · {fmt(idx.desc.get(n.id) ?? 0)} צאצאים</small></div>
        <button role="menuitem" className="x-ok" disabled={busy || !canApprove} onClick={() => { setMenu(null); void approveAny(n.id) }}>
          <i>✓</i>{n.status === 'rejected' || p.rejected.length ? 'בטל דחייה ואשר' : 'אשר'}{up > 0 ? ` (ועוד ${ancestorsWord(up)})` : ''}
        </button>
        <button role="menuitem" className="x-no" disabled={busy || n.status === 'rejected'} onClick={() => { setMenu(null); setDlg({ kind: 'reject', id: n.id, reason: '' }) }}>
          <i>✕</i>דחה, וכל מי שתחתיו נפסל
        </button>
        <button role="menuitem" className="x-mg" disabled={busy || !n.parent_id} onClick={() => { setMenu(null); toggleMark(n.id) }}>
          <i>{marked ? '−' : '⧉'}</i>{marked ? 'הוצא מהמיזוג' : 'סמן למיזוג'}
        </button>
        <hr />
        <button role="menuitem" onClick={() => pick(n.id)}><i>←</i>עבור אליו</button>
        <button role="menuitem" disabled={busy || !canAddUnder(n)} title={addWhy(n)}
          onClick={() => { setMenu(null); setDlg({ kind: 'add', id: n.id, name: '', relation: 'בן' }) }}><i>+</i>הוסף דור מתחתיו</button>
        <button role="menuitem" disabled={busy || !n.parent_id} onClick={() => { pick(n.id); void loadCands(n.id) }}><i>?</i>מי כתב את השם הזה?</button>
        <button role="menuitem" disabled={busy || !canPending} onClick={() => { setMenu(null); void pending(n.id) }}><i>↺</i>החזר לממתין</button>
        <button role="menuitem" disabled={busy || !n.parent_id} onClick={() => { setMenu(null); setDlg({ kind: 'rename', id: n.id, name: n.name }) }}><i>✎</i>ערוך שם</button>
      </div>
    )
  })()

  // ── חלונות: מיזוג, דחייה, הוספת דור ──
  const dlgEl = dlg && (() => {
    if (dlg.kind === 'merge') {
      const ms = dlg.ids.map(id => byId.get(id)).filter((k): k is NewTreeNode => !!k)
      const k = ms.reduce((s, n) => s + kidsN(n.id), 0)
      const g = ms.reduce((s, n) => s + (kidsOf.get(n.id) ?? []).reduce((a, x) => a + kidsN(x.id), 0), 0)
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
          <p className="sub">הילדים של כולם והמשפחות המחוברות עוברים לשם שנשאר. אפשר גם לתקן אותו.</p>
          {ms.some(n => n.status === 'rejected') && <p className="warn">אחת הרשומות נדחתה. אחרי המיזוג הסטטוס יהיה: {ST[st]}.</p>}
          <div className="opts" role="radiogroup" aria-label="השם שנשאר">
            {ms.map(n => (
              <label key={n.id} className={`opt${n.id === dlg.keepId ? ' on' : ''}`}>
                <input type="radio" name="keep" checked={n.id === dlg.keepId} disabled={busy} onChange={() => setDlg({ ...dlg, keepId: n.id, name: n.name })} />
                <span><bdi className={`t-${stOf(n.status)}`}>{n.name}</bdi><small>{ST[stOf(n.status)]} · {fmt(kidsN(n.id))} ילדים · {fmt(idx.famT.get(n.id) ?? 0)} משפחות</small></span>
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
            <button className="btn pri" disabled={busy || ms.length < 2} onClick={() => void doMerge()}>{busy ? 'ממזג…' : '⧉ מזג לשם אחד'}</button>
            <button className="btn" disabled={busy} onClick={() => setDlg(null)}>ביטול</button>
          </div>
        </>
      )
    }
    const n = byId.get(dlg.id)
    if (!n) return null
    if (dlg.kind === 'rename') {
      const d = idx.desc.get(n.id) ?? 0
      return (
        <>
          <h2 id="dlg-t">עריכת שם · דור {n.generation}</h2>
          <p className="sub">{d ? `השם יתעדכן בסדר הדורות של כל מי שמתחתיו (${fmt(d)}).` : 'השם יתעדכן בעץ ובכרטסת של המשפחה.'}</p>
          <div className="field">
            <label htmlFor="rn">השם המלא</label>
            <input id="rn" autoFocus maxLength={150} value={dlg.name} disabled={busy}
              onChange={e => setDlg({ ...dlg, name: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') void saveName() }} />
          </div>
          <div className="foot">
            <button className="btn pri" disabled={busy || dlg.name.trim().length < 2 || dlg.name.trim() === n.name} onClick={() => void saveName()}>{busy ? 'שומר…' : 'שמור שם'}</button>
            <button className="btn" disabled={busy} onClick={() => setDlg(null)}>ביטול</button>
          </div>
        </>
      )
    }
    if (dlg.kind === 'reject') {
      const d = idx.desc.get(n.id) ?? 0
      const f = idx.famT.get(n.id) ?? 0
      return (
        <>
          <h2 id="dlg-t">לדחות את <bdi>{short(n.name)}</bdi>?</h2>
          <p className="sub">{d ? `גם ${fmt(d)} הצאצאים שמתחתיו ייפסלו${f ? `, ו-${fmt(f)} משפחות מחוברות לענף` : ''}.` : 'אין צאצאים מתחתיו.'} המשפחות שנרשמו תחתיו יראו את הסיבה בכניסה.</p>
          <div className="field">
            <label htmlFor="rr">סיבת הדחייה (חובה)</label>
            <textarea id="rr" maxLength={500} autoFocus placeholder="למשל: לא מופיע בקובץ המאושר" value={dlg.reason}
              onChange={e => setDlg({ ...dlg, reason: e.target.value })} />
          </div>
          <div className="foot">
            <button className="btn dng" disabled={busy || !dlg.reason.trim()} onClick={() => void reject(n.id, dlg.reason.trim())}>
              {busy ? 'דוחה…' : `✕ דחה${d ? ' ואת כל צאצאיו' : ''}`}
            </button>
            <button className="btn" disabled={busy} onClick={() => setDlg(null)}>ביטול</button>
          </div>
        </>
      )
    }
    return (
      <>
        <h2 id="dlg-t">דור חדש מתחת ל<bdi>{short(n.name)}</bdi></h2>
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
          <p className="warn" style={{ marginTop: 12 }}>כבר קיים תחתיו: <bdi>{dlg.existing.name}</bdi>.{' '}
            <button className="link" onClick={() => { const id = dlg.existing!.id; setDlg(null); pick(id) }}>עבור אליו</button> ואשר אותו, כך לא נוצר כפיל.</p>
        ) : dlg.similar && (
          <p className="warn" style={{ marginTop: 12 }}>כבר קיים שם דומה תחתיו: <bdi>{dlg.similar}</bdi>. לחיצה נוספת תוסיף בכל זאת.</p>
        )}
        <div className="foot">
          <button className="btn pri" disabled={busy || dlg.name.trim().length < 2 || !!dlg.existing} onClick={() => void saveChild()}>{busy ? 'מוסיף…' : '+ הוסף ומצא משפחות'}</button>
          <button className="btn" disabled={busy} onClick={() => setDlg(null)}>ביטול</button>
        </div>
      </>
    )
  })()

  // ── "מי כתב את השם הזה?" ──
  const candsEl = !dlg && cands && cands.forId === cur.id && (
    <>
      <h2 id="dlg-t">מי כתב את <bdi>{short(cur.name)}</bdi>?</h2>
      <p className="sub">משפחות שכתבו את השם הזה בדור {cur.generation} ועדיין לא מחוברות. מחברים בלחיצה.</p>
      <div className="cands">
        {cands.loading ? <p className="note">מחפש בכל המשפחות…</p>
          : cands.list.length === 0 ? <p className="note">לא נמצאו משפחות שכתבו את השם הזה תחת <bdi>{short(byId.get(cur.parent_id ?? '')?.name ?? '')}</bdi> ועדיין לא מחוברות.</p>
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
              </>
            )}
        {!busy && cands.progress && <p className="note">{cands.progress}</p>}
      </div>
      <div className="foot">
        {cands.list.length > 0 && (
          <button className="btn pri" disabled={busy || !cands.sel.size} onClick={() => void connectCands()}>
            {busy ? cands.progress || 'מחבר…' : `חבר ${cands.sel.size} משפחות ל${short(cur.name)}`}
          </button>
        )}
        <button className="btn" disabled={busy} onClick={() => setCands(null)}>סגור</button>
      </div>
    </>
  )

  const total = nodes.length
  const okAll = nodes.filter(n => n.status === 'verified').length
  const mergePar = merge ? byId.get(merge.pid) : null

  return (
    <div className="lt">
      <style>{NEW_TREE_CSS}</style>

      <header className="top">
        <h1>עץ הדורות</h1>
        <div className="pill" title="מאושרים בכל העץ">
          <span className="ring" style={{ background: `conic-gradient(var(--ok) ${(okAll / Math.max(total, 1)) * 100}%, #EDE7DA 0)` }}><i /></span>
          <span><b className="num">{fmt(okAll)}</b> מאושרים מתוך <b className="num">{fmt(total)}</b></span>
        </div>
        <div className="today" title="כמה אישרת היום">אישרת היום <b key={today} className={`num${today ? ' bump' : ''}`}>{fmt(today)}</b></div>
        <span className="sp" />
        <div className="search">
          <input ref={qRef} type="search" autoComplete="off" placeholder="חיפוש שם, גם בכתיב אחר" aria-label="חיפוש אדם לפי שם"
            value={q} onChange={e => { setQ(e.target.value); setHitsOpen(true) }} onBlur={() => setTimeout(() => setHitsOpen(false), 200)}
            onKeyDown={e => { if (e.key === 'Enter' && hits[0]) { pick(hits[0].id); setQ(''); e.currentTarget.blur() } }} />
          <kbd>/</kbd>
          {hitsOpen && q.trim().length >= 2 && (
            <div className="hits">
              {hits.length ? hits.map((h, i) => {
                const p = h.parent_id ? byId.get(h.parent_id) : null
                return (
                  <button key={h.id} className={i ? '' : 'on'} onMouseDown={e => e.preventDefault()} onClick={() => { pick(h.id); setQ('') }}>
                    <span><bdi className={`t-${stOf(h.status)}`}>{short(h.name)}</bdi><br /><small>{p ? `${isLaw(h.relation) ? 'חתן' : 'בן'} ${label(p.name)}` : 'ראש השושלת'}</small></span>
                    <small>דור {h.generation} · {ST[stOf(h.status)]}</small>
                  </button>
                )
              }) : <div className="empty">לא נמצא. נסו חלק מהשם.</div>}
            </div>
          )}
        </div>
        {openPref && (
          <span className="pref">כרטסות נפתחות ב<b>{openPref === 'new' ? 'חלון חדש' : 'אותו חלון'}</b> ·
            <button type="button" onClick={() => { setOpenPref(null); try { localStorage.removeItem(PREF_KEY) } catch { /* */ } toast('מעכשיו נשאל שוב בכל פתיחה') }}>לשאול שוב</button>
          </span>
        )}
        <button className="ghost" aria-pressed={onlyPend} onClick={() => setOnlyPend(v => !v)}>רק ממתינים</button>
        <button className="ghost" aria-pressed={view === 'dups'} onClick={() => { setView(v => (v === 'dups' ? 'person' : 'dups')); setMore(STEP) }}>
          כפילויות <i className="num">{fmt(allSugs.length)}</i>
        </button>
      </header>

      <div className="work">
        <aside className="nav" aria-label="ניווט בעץ">
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={navTab === 'route'} onClick={() => setNavTab('route')}>איפה אני</button>
            <button role="tab" aria-selected={navTab === 'tree'} onClick={() => { setNavTab('tree'); setTreeRoot(rootId) }}>מצב העץ</button>
          </div>
          <div className="nb">{navTab === 'route' ? navRoute() : navTree()}</div>
        </aside>
        <div className="col">
          <section className="stage" ref={stageRef}>
            {view === 'gen' ? stageGen() : view === 'dups' ? stageDups() : stagePerson()}
          </section>
          {merge && (
            <div className="mbar" role="region" aria-label="מיזוג">
              <b>מצב מיזוג · <span className="num">{merge.ids.size}</span> נבחרו</b>
              <span>לוחצים על אחים תחת {label(mergePar?.name ?? '')} כדי לסמן</span>
              <button onClick={() => setMerge(null)}>ביטול</button>
              <button className="go" disabled={busy || merge.ids.size < 2} onClick={() => openMergeDialog([...merge.ids])}>בחירת השם ←</button>
            </div>
          )}
          {view === 'person' && dock()}
        </div>
      </div>

      {menuEl}

      {(dlgEl || candsEl) && (
        <div className="scrim" onClick={e => { if (e.target === e.currentTarget && !busy) { if (dlg) setDlg(null); else setCands(null) } }}>
          <div className="dlg" role="dialog" aria-modal="true" aria-labelledby="dlg-t">{dlgEl || candsEl}</div>
        </div>
      )}

      {cardAsk && (
        <div className="scrim" onClick={e => { if (e.target === e.currentTarget) setCardAsk(null) }}>
          <div className="dlg kq" role="dialog" aria-modal="true" aria-labelledby="kq-t">
            <button type="button" className="x" aria-label="סגירה" onClick={() => setCardAsk(null)}>×</button>
            <h2 id="kq-t">לפתוח את הכרטסת בחלון חדש או כאן?</h2>
            {cardAsk.list.length === 1
              ? <p className="sub">הכרטסת של <b><bdi>{cardAsk.list[0].name}</bdi></b></p>
              : (
                <>
                  <p className="sub">{fmt(cardAsk.list.length)} משפחות רשומות על <b><bdi>{cardAsk.who}</bdi></b>. איזו כרטסת לפתוח?</p>
                  <div className="opts">
                    {cardAsk.list.map(r => (
                      <label key={r.id} className={`opt kopt${cardAsk.sel === r.id ? ' on' : ''}`}>
                        <input type="radio" name="kq-fam" checked={cardAsk.sel === r.id} onChange={() => setCardAsk({ ...cardAsk, sel: r.id })} />
                        <bdi>{r.name}</bdi>
                      </label>
                    ))}
                  </div>
                </>
              )}
            <div className="wch">
              {(['new', 'here'] as const).map(w => (
                <button key={w} type="button" className={w === 'new' ? 'pri' : ''} autoFocus={w === 'new'}
                  onClick={() => {
                    if (cardAsk.remember) { setOpenPref(w); try { localStorage.setItem(PREF_KEY, w) } catch { /* */ } }
                    const id = cardAsk.sel
                    setCardAsk(null)
                    openCard(id, w)
                  }}>
                  <CardIco k={w} />
                  <b>{w === 'new' ? 'חלון חדש' : 'באותו חלון'}</b>
                  <small>{w === 'new' ? 'העץ נשאר פתוח כאן, באותה נקודה' : 'חוזרים לעץ בכפתור "אחורה"'}</small>
                </button>
              ))}
            </div>
            <label className="rem">
              <input type="checkbox" checked={cardAsk.remember} onChange={e => setCardAsk({ ...cardAsk, remember: e.target.checked })} />
              זכור את הבחירה שלי<small>אפשר לבטל ליד החיפוש</small>
            </label>
            <p className="tip"><kbd>Ctrl</kbd>+לחיצה על הכפתור פותחת תמיד חלון חדש, בלי השאלה.</p>
          </div>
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
          {toastS.undo && <button disabled={busy} onClick={() => { const u = toastS.undo!; setToastS(null); void u() }}>בטל</button>}
        </div>
      )}
    </div>
  )
}
