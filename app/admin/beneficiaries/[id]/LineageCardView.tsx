'use client'
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { ApproveLineageDialog, approveSummary, type ApproveStart } from '@/components/lineage/ApproveLineageDialog'
import { useCan } from '@/components/StaffPermissions'
import { genColor, asGenStatus } from '@/lib/lineageDeviation'
import LineageChainView, { fullName } from '@/components/lineage/LineageChainView'
import type { ChainGen } from './LineageChainChips'
import s from './LineageCardView.module.css'

// ─────────────────────────────────────────────────────────────────────────────
// 🌳 15.12 — "סדר הדורות" בכרטסת המשפחה, בדיוק לפי המוקאפ שאושר (lineage-card-v2):
//   • "משפחה זו הינה דור N למרן החתם סופר זיע"א" / "להלן סדר הדורות:"
//   • סרגל + רשימה, כל דור בצבע הסטטוס שלו, הנרשם מסומן "הנרשם · הכרטסת הזאת"
//   • לחיצה על דור → העץ האמיתי באותו דור: האב ואחיו, הדור ואחיו, ילדיו
//   • מפת המשפחה: ציר זהב מהחתם סופר עד המשפחה, בכל דור הענף שבשרשרת עם
//     גודלו מול אחיו, והענפים המקבילים — כל שם פותח את העץ.
// ⚠️ הוסרו (שלמה): "תיקון סדר הדורות" (תיקון ידני), "שנה שיוך לעץ",
//   "הצג עץ שושלת מלא". אישור / החזרה לממתין נשארו — בכותרת העץ, לדור שבשרשרת.
// 🎨 הסרגל והרשימה צבועים לפי `color` שחושב בשרת מול הקובץ המאושר (כמו
//   בצ'יפים הקודמים); העץ והמפה — לפי הסטטוס של הצומת בעץ עצמו.
// ─────────────────────────────────────────────────────────────────────────────

type Tone = 'ok' | 'wait' | 'no'
type Row = [number, number, number, number, string]
const TONE: Tone[] = ['wait', 'ok', 'no']
const ST = ['ממתין', 'מאושר', 'נדחה']
const fromColor = (c: 'green' | 'orange' | 'red'): Tone => c === 'green' ? 'ok' : c === 'red' ? 'no' : 'wait'
const T: Record<Tone, string> = { ok: s.tok, wait: s.twait, no: s.tno }
const C: Record<Tone, string> = { ok: s.cok, wait: s.cwait, no: s.cno }
const B: Record<Tone, string> = { ok: s.bok, wait: s.bwait, no: s.bno }
const fmt = (n: number) => n.toLocaleString('he-IL')
const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ')

export { fullName }

interface Tree {
  P: number[]; G: number[]; S: number[]; R: number[]; NM: string[]
  K: number[][]; DESC: number[]; N: number; root: number; me: number
}

function buildTree(rows: Row[], me: number): Tree {
  const N = rows.length
  const P = rows.map(r => r[0]), G = rows.map(r => r[1]), S = rows.map(r => r[2]), R = rows.map(r => r[3]), NM = rows.map(r => r[4])
  const K: number[][] = Array.from({ length: N }, () => [])
  for (let i = 0; i < N; i++) if (P[i] >= 0) K[P[i]].push(i)
  const coll = new Intl.Collator('he')
  for (const k of K) if (k.length > 1) k.sort((a, b) => coll.compare(NM[a], NM[b]))
  const DESC = new Array<number>(N).fill(0)
  const ord = [...Array(N).keys()].sort((a, b) => G[b] - G[a])
  for (const i of ord) { const p = P[i]; if (p >= 0) DESC[p] += DESC[i] + 1 }
  let root = -1
  for (let i = 0; i < N; i++) if (P[i] < 0 && G[i] === 1) { root = i; break }
  return { P, G, S, R, NM, K, DESC, N, root, me }
}

export default function LineageCardView({ beneficiaryId, nodeId, gens, selfIsNode }: {
  beneficiaryId: string
  /** lineage_node_id — הצומת האחרון של המשפחה בעץ (null = לא משויכת). */
  nodeId: string | null
  /** סדר הדורות המוצג (כולל הנרשם בסוף), עם הצבע מהשרת. */
  gens: ChainGen[]
  /** האם הנרשם עצמו הוא צומת בעץ (ולא רק דור שנוסף לתצוגה אחרי אביו). */
  selfIsNode: boolean
}) {
  const router = useRouter()
  const toast = useToast()
  const [tree, setTree] = useState<Tree | null>(null)
  const [loadErr, setLoadErr] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [cur, setCur] = useState<number | null>(null)
  const [selGen, setSelGen] = useState<number | null>(null)
  const [moreK, setMoreK] = useState(24)
  const [openRows, setOpenRows] = useState<Set<number>>(new Set())
  const [showSibs, setShowSibs] = useState(true)
  const [hov, setHov] = useState<{ row: number; i: number } | null>(null)
  const [approveStart, setApproveStart] = useState<ApproveStart | null>(null)
  // 🖱️ 17.12 — קליק ימני על דור: אשר / דחה / החזר לממתין (כמו בעץ הדורות החדש).
  const [menu, setMenu] = useState<{ i: number | null; gen: number | null; x: number; y: number } | null>(null)
  const [rej, setRej] = useState<{ i: number; reason: string } | null>(null)
  // ✏️ 23.12 — קליק ימני → עריכת השם של אותו דור.
  const [ren, setRen] = useState<{ i: number; name: string } | null>(null)
  const canEdit = useCan('lineage', 'edit')
  const [saving, setSaving] = useState(false)

  const sorted = useMemo(() => [...gens].sort((a, b) => a.generation - b.generation), [gens])
  const selfGen = sorted.length ? sorted[sorted.length - 1].generation : 0
  const self = sorted[sorted.length - 1]
  const toneOf = (g: ChainGen): Tone => fromColor(g.color ?? genColor(g.generation, asGenStatus(g.status)))

  useEffect(() => {
    if (!nodeId) return
    let off = false
    fetch(`/api/admin/lineage/card-tree?nodeId=${encodeURIComponent(nodeId)}`, { cache: 'no-store' })
      .then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status))))
      .then((d: { rows: Row[]; me: number }) => { if (!off) { setTree(buildTree(d.rows ?? [], d.me ?? -1)); setLoadErr(false) } })
      .catch(() => { if (!off) setLoadErr(true) })
    return () => { off = true }
  }, [nodeId, reloadKey])

  // השרשרת בעץ: מהשורש עד הצומת של המשפחה.
  const CH = useMemo(() => {
    if (!tree || tree.me < 0) return [] as number[]
    const c: number[] = []
    for (let i = tree.me, g = 0; i >= 0 && g < 60; i = tree.P[i], g++) c.unshift(i)
    return c
  }, [tree])
  const ONP = useMemo(() => new Set(CH), [CH])
  const nodeAtGen = (g: number) => (tree ? CH.find(i => tree.G[i] === g) : undefined) ?? null
  const isSelfNode = (i: number) => selfIsNode && tree != null && i === tree.me

  // ברירת המחדל: העץ פתוח על המשפחה עצמה.
  const shown = cur ?? (tree && tree.me >= 0 ? tree.me : null)
  // הדור המסומן בסרגל וברשימה: מה שנבחר שם, או הדור של הצומת הפתוח אם הוא בשרשרת.
  const selectedGen = selGen ?? (cur == null ? selfGen : (tree && cur >= 0 && ONP.has(cur) ? tree.G[cur] : null))

  const pickGen = (g: number) => {
    setSelGen(g); setMoreK(24)
    const n = nodeAtGen(g)
    // הנרשם אינו צומת בעץ → מציגים את אביו, הצומת האחרון של המשפחה.
    if (n == null && g === selfGen && tree && tree.me >= 0) { setCur(tree.me); return }
    setCur(n ?? -1)
  }
  const go = (i: number) => { setCur(i); setSelGen(null); setMoreK(24) }
  const goScroll = (i: number) => { go(i); document.getElementById('lc-tree')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null) }
    window.addEventListener('click', close); window.addEventListener('scroll', close, true); window.addEventListener('resize', close)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('click', close); window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close)
      window.removeEventListener('keydown', key)
    }
  }, [menu])

  const reload = () => { setReloadKey(k => k + 1); router.refresh() }

  // המזהה של צומת בעץ (העץ נשלח בלי מזהים) — השרת מאמת שם, דור ושם אב.
  const resolveId = async (i: number): Promise<string | null> => {
    if (!tree) return null
    const p = tree.P[i]
    const q = new URLSearchParams({ at: String(i), name: tree.NM[i], gen: String(tree.G[i]), pname: p >= 0 ? tree.NM[p] : '' })
    const r = await fetch(`/api/admin/lineage/card-tree?${q}`, { cache: 'no-store' })
    const j = await r.json().catch(() => null) as { id?: string; error?: string } | null
    if (!r.ok || !j?.id) { toast.error(j?.error ?? 'הדור לא נמצא בעץ'); setReloadKey(k => k + 1); return null }
    return j.id
  }
  const postTree = async (body: object) => {
    const r = await fetch('/api/admin/lineage/new-tree', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    const j = await r.json().catch(() => null) as { error?: string; ids?: string[]; keptProtected?: number; registrants?: number } | null
    return { ok: r.ok, status: r.status, j }
  }

  const openMenu = (e: MouseEvent, i: number | null, gen: number | null = null) => {
    e.preventDefault(); e.stopPropagation()
    setMenu({ i, gen, x: e.clientX, y: e.clientY })
  }
  const ctxGen = (g: number, e: MouseEvent) => {
    const n = nodeAtGen(g)
    openMenu(e, n ?? (g === selfGen && selfIsNode && tree && tree.me >= 0 ? tree.me : null), g)
  }

  // אישור. דור שנדחה (גם אוטומטית), או שאב שלו נדחה: קודם מבטלים את הדחיות בשרשרת
  // מלמעלה למטה ("החזר לממתין", שמחזיר גם את המשפחות שנפסלו), ואז האישור הרגיל.
  // דור בשרשרת המשפחה — לפי הכרטסת והדור (כמו "אשר דור זה"); אחר — לפי הצומת.
  const approveAt = async (i: number) => {
    if (!tree) return
    const up: number[] = []
    for (let x = i, g = 0; x >= 0 && g < 60; x = tree.P[x], g++) if (tree.S[x] === 2) up.unshift(x)
    if (up.length) {
      const top = up[0]
      const who = top === i ? fullName(tree.NM[i]) : `${fullName(tree.NM[top])} (אב בשרשרת)`
      if (!window.confirm(`${who} נדחה.\nלבטל את הדחייה ולאשר?`)) return
    }
    setSaving(true)
    try {
      for (const x of up) {
        const id = await resolveId(x)
        if (!id) return
        const r = await postTree({ action: 'pending', nodeId: id })
        // 409 "כבר ממתין" — חזר כבר עם דור שמעליו.
        if (!r.ok && r.status !== 409) { toast.error(r.j?.error ?? 'ביטול הדחייה נכשל'); reload(); return }
      }
      if (ONP.has(i) && tree.G[i] > 1) setApproveStart({ beneficiaryId, generation: tree.G[i] })
      else { const id = await resolveId(i); if (id) setApproveStart({ nodeId: id }) }
      if (up.length) setReloadKey(k => k + 1)
    } catch { toast.error('שגיאת רשת') } finally { setSaving(false) }
  }

  const doReject = async () => {
    if (!tree || !rej || !rej.reason.trim()) return
    const name = fullName(tree.NM[rej.i])
    setSaving(true)
    try {
      const id = await resolveId(rej.i)
      if (!id) return
      const r = await postTree({ action: 'reject', nodeId: id, reason: rej.reason.trim() })
      if (!r.ok) { toast.error(r.j?.error ?? 'הדחייה נכשלה'); return }
      const d = Math.max((r.j?.ids?.length ?? 1) - 1, 0)
      toast.success(`נדחה ${name}${d ? ` ו-${fmt(d)} צאצאים` : ''}`)
      setRej(null); reload()
    } catch { toast.error('שגיאת רשת') } finally { setSaving(false) }
  }

  // החזרת דור לממתין — בעץ עצמו (אותה פעולה כמו בעץ הדורות החדש).
  const returnPending = async (i: number) => {
    if (!tree) return
    const name = fullName(tree.NM[i])
    if (!window.confirm(tree.S[i] === 2
      ? `להחזיר את ${name} (דור ${tree.G[i]}) לממתין?\nהדחייה מתבטלת גם לדורות שנדחו איתו.`
      : `להחזיר את ${name} (דור ${tree.G[i]}) לממתין בעץ הדורות?\nמאושרים שמתחתיו יחזרו גם הם לממתין. דורות מהקובץ המאושר לא יורדים.`)) return
    setSaving(true)
    try {
      const id = await resolveId(i)
      if (!id) return
      const r = await postTree({ action: 'pending', nodeId: id })
      if (!r.ok) { toast.error(r.j?.error ?? 'הפעולה נכשלה'); return }
      const fams = r.j?.registrants ?? 0
      toast.success([`${name} חזר לממתין`,
        fams === 1 ? 'משפחה אחת יצאה מ"נדחה"' : fams ? `${fmt(fams)} משפחות יצאו מ"נדחה"` : '',
        r.j?.keptProtected ? `${r.j.keptProtected} דורות מהקובץ המאושר נשארו מאושרים` : ''].filter(Boolean).join('. '))
      reload()
    } catch { toast.error('שגיאת רשת') } finally { setSaving(false) }
  }

  // עריכת השם בצומת עצמו: השרשרת מתעדכנת אצל כל מי שתחתיו, והקובץ המאושר עוקב.
  const saveName = async () => {
    if (!tree || !ren || saving) return
    const name = ren.name.trim().replace(/\s+/g, ' ')
    if (name.length < 2 || name === tree.NM[ren.i]) return
    setSaving(true)
    try {
      const id = await resolveId(ren.i)
      if (!id) return
      const r = await fetch('/api/admin/lineage', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, name }),
      })
      const j = await r.json().catch(() => null) as { error?: string } | null
      if (!r.ok) { toast.error(j?.error ?? 'שמירת השם נכשלה'); return }
      toast.success(`השם עודכן: ${fullName(name)}`)
      setRen(null); reload()
    } catch { toast.error('שגיאת רשת') } finally { setSaving(false) }
  }

  // ── סרגל + רשימה: התצוגה האחת של סדר הדורות (LineageChainView), כמו בכל המערכת ──
  // 🔴 23.12 — דור שממתין בעץ מוצג "ממתין" גם כשאינו בקובץ המאושר, עם תגית שאומרת
  // זאת. קודם הוא נשאר אדום, ו"החזר לממתין" נראה כאילו לא עשה כלום.
  const chainGens = sorted.map(g => {
    const color = g.color ?? genColor(g.generation, asGenStatus(g.status))
    return color === 'red' && g.status === 'pending'
      ? { ...g, color: 'orange' as const, badge: 'לא בקובץ המאושר' }
      : { ...g, color }
  })

  // ── העץ בדור הנבחר ──
  let treeBody: ReactNode
  if (!nodeId) treeBody = <div className={s.empty}>המשפחה עוד לא משויכת לעץ הדורות, ולכן אין עץ להציג.</div>
  else if (loadErr) treeBody = <div className={s.empty}>טעינת העץ נכשלה. <button type="button" className={s.ghost} onClick={() => { setLoadErr(false); setReloadKey(k => k + 1) }}>נסו שוב</button></div>
  else if (!tree) treeBody = <div className={s.loading}><Loader2 size={15} className="animate-spin" /> טוען את העץ…</div>
  else if (tree.me < 0) treeBody = <div className={s.empty}>הצומת של המשפחה לא נמצא בעץ.</div>
  else if (shown == null || shown < 0) treeBody = <div className={s.empty}>דור {selGen} עוד לא משויך לעץ הדורות.</div>
  else {
    const { P, G, S, R, NM, K } = tree
    const i = shown, p = P[i], gp = p >= 0 ? P[p] : -1
    const sib = p >= 0 ? K[p].filter(x => x !== i) : []
    const unc = gp >= 0 ? K[gp].filter(x => x !== p) : []
    const path: number[] = []; for (let x = i, g = 0; x >= 0 && g < 60; x = P[x], g++) path.unshift(x)
    const kids = K[i].slice().sort((a, b) => Number(ONP.has(b)) - Number(ONP.has(a)))
    const tone = (x: number) => TONE[S[x]]
    const node = (x: number, me = false) => (
      <button key={x} type="button" onClick={() => go(x)} onContextMenu={e => openMenu(e, x)} className={cx(s.nd, s[tone(x)], me && s.me, ONP.has(x) && s.op)}>
        <span className={s.ndT}>
          <span className={cx(s.ndN, !me && T[tone(x)])}>{fullName(NM[x])}</span>
          <span className={s.ndX}>דור {G[x]}{R[x] === 2 ? ' · חתן' : ''}{K[x].length ? ` · ${fmt(K[x].length)} ילדים` : ''}</span>
          {/* ⚠️ בכרטיס צר (ילדים) התווית יורדת לשורה משלה — לידה היא נחתכה */}
          {!me && ONP.has(x) && <span className={s.pathLine}><span className={s.path}>{isSelfNode(x) ? 'המשפחה הזאת' : 'בשרשרת המשפחה'}</span></span>}
        </span>
        {me && ONP.has(x) && <span className={s.path}>{isSelfNode(x) ? 'המשפחה הזאת' : 'בשרשרת המשפחה'}</span>}
        <span className={cx(s.chip, C[tone(x)])}>{ST[S[x]]}</span>
      </button>
    )
    const chip = (x: number) => (
      <button key={x} type="button" title={ST[S[x]]} onClick={() => go(x)} onContextMenu={e => openMenu(e, x)} className={cx(s.tc, T[tone(x)], ONP.has(x) && s.op)}>{fullName(NM[x])}</button>
    )
    const onChain = ONP.has(i) && G[i] > 1
    treeBody = (
      <>
        <div className={s.th}>
          <span className={cx(s.gtag, s.num)}>דור {G[i]}</span>
          <h2 className={T[tone(i)]} onContextMenu={e => openMenu(e, i)}>{fullName(NM[i])}</h2>
          <span className={s.acts}>
            {onChain && S[i] !== 1 && <button type="button" className={s.okBtn} disabled={saving} onClick={() => void approveAt(i)}>{S[i] === 2 ? 'בטל דחייה ואשר' : 'אשר דור זה'}</button>}
            {onChain && S[i] !== 0 && <button type="button" className={s.ghost} disabled={saving} onClick={() => void returnPending(i)}>{saving ? 'מחזיר…' : 'החזר לממתין'}</button>}
            {i !== tree.me && <button type="button" className={s.ghost} onClick={() => go(tree.me)}>חזרה למשפחה הזאת</button>}
          </span>
        </div>
        <div className={s.bc}>
          {path.map((x, k) => (
            <span key={x}>{k > 0 && '› '}<button type="button" className={T[tone(x)]} onClick={() => go(x)} onContextMenu={e => openMenu(e, x)}>{fullName(NM[x])}{isSelfNode(x) ? ' (הנרשם)' : ''}</button></span>
          ))}
        </div>
        {p >= 0 && (
          <>
            <div className={s.lvl}>
              <div className={s.lb}>האב · דור {G[p]}</div>
              <div className={s.bd}>
                {node(p)}
                {unc.length > 0 && <div className={s.tray}><span className={s.tl}>אחיו של האב ({fmt(unc.length)})</span>{unc.slice(0, 30).map(chip)}{unc.length > 30 && <span className={s.tc}>ועוד {fmt(unc.length - 30)}</span>}</div>}
              </div>
            </div>
            <div className={s.arr} />
          </>
        )}
        <div className={s.lvl}>
          <div className={s.lb}>{isSelfNode(i) ? 'המשפחה' : 'הדור הנבחר'}</div>
          <div className={s.bd}>
            {node(i, true)}
            {sib.length > 0 && <div className={s.tray}><span className={s.tl}>אחים ({fmt(sib.length)})</span>{sib.slice(0, 40).map(chip)}{sib.length > 40 && <span className={s.tc}>ועוד {fmt(sib.length - 40)}</span>}</div>}
          </div>
        </div>
        <div className={s.arr} />
        <div className={s.lvl}>
          <div className={s.lb}>ילדיו{kids.length ? ` (${fmt(kids.length)})` : ''}</div>
          <div className={s.bd}>
            {!kids.length
              ? <div className={s.empty}>{isSelfNode(i) ? 'עוד לא נרשמו ילדים מתחת למשפחה הזאת.' : 'אין ילדים רשומים מתחת לצומת הזה.'}</div>
              : <div className={s.kids}>{kids.slice(0, moreK).map(x => node(x))}{kids.length > moreK && <button type="button" className={s.more} onClick={() => setMoreK(m => m + 48)}>הצג עוד {fmt(kids.length - moreK)}</button>}</div>}
          </div>
        </div>
      </>
    )
  }

  // ── מפת המשפחה ──
  let map: ReactNode = null
  if (tree && CH.length) {
    const { P, G, S, R, NM, K, DESC, N } = tree
    const sz = (x: number) => DESC[x] + 1
    const steps = CH.map((i, k) => {
      const p = P[i]
      const sibs = p >= 0 ? K[p].filter(x => x !== i).sort((a, b) => sz(b) - sz(a)) : []
      const all = p >= 0 ? [i, ...sibs] : [i]
      const tot = all.reduce((a, x) => a + sz(x), 0)
      const pct = p >= 0 ? Math.round(sz(i) / tot * 100) : 100
      const me = isSelfNode(i)
      const lim = openRows.has(k) ? sibs.length : 8
      const t = TONE[S[i]]
      const desc = me ? (K[i].length ? `${fmt(K[i].length)} ילדים רשומים` : 'עוד לא נרשמו ילדים') : `${fmt(DESC[i])} צאצאים${p >= 0 ? ` · ${pct}% מהענף של האב` : ' · כל העץ'}`
      return (
        <li key={i} className={cx(s.step, me && s.self)} style={{ animationDelay: `${k * 50}ms` }}>
          <div className={s.slb}><b className={s.num}>דור {G[i]}</b><small>{p >= 0 ? `${fmt(all.length)} ענפים` : 'שורש העץ'}</small></div>
          <div className={s.rail}><i className={s[t]} /></div>
          <div>
            <button type="button" className={cx(s.mc, s[t], i === shown && s.open)} onClick={() => goScroll(i)} onContextMenu={e => openMenu(e, i)}>
              <span className={s.mtop}>
                <span className={cx(s.mn, T[t])}>{fullName(NM[i])}</span>
                {R[i] === 2 && <span className={cx(s.chip, s.claw)}>חתן</span>}
                <span className={cx(s.chip, C[t])}>{ST[S[i]]}</span>
              </span>
              <span className={s.mx}>{desc}</span>
              {me && <span className={s.tagMe}>הנרשם · הכרטסת הזאת</span>}
              {p >= 0 && (
                <span className={cx(s.bar, hov?.row === k && s.hov)} title="גודל הענף לעומת אחיו">
                  {all.map(x => <span key={x} title={`${fullName(NM[x])} · ${fmt(sz(x))}`} style={{ flex: sz(x) }}
                    className={cx(x === i ? s.bme : B[TONE[S[x]]], hov?.row === k && hov.i === x && s.hl)}
                    onMouseEnter={() => setHov({ row: k, i: x })} onMouseLeave={() => setHov(null)} />)}
                </span>
              )}
            </button>
          </div>
          <div className={s.sibs}>
            {sibs.length ? (
              <>
                <div className={s.tl}>ענפים מקבילים בדור {G[i]} ({fmt(sibs.length)}) · המספר = צאצאים</div>
                <div className={s.pills}>
                  {sibs.slice(0, lim).map(x => (
                    <button key={x} type="button" title={`${NM[x]} · ${ST[S[x]]}`} onClick={() => goScroll(x)} onContextMenu={e => openMenu(e, x)}
                      onMouseEnter={() => setHov({ row: k, i: x })} onMouseLeave={() => setHov(null)}
                      className={cx(s.pl, x === shown && s.open, hov?.row === k && hov.i === x && s.hl)}>
                      <i className={s[TONE[S[x]]]} /><span className={T[TONE[S[x]]]}>{fullName(NM[x])}</span><em className={s.num}>{fmt(DESC[x])}</em>
                    </button>
                  ))}
                  {sibs.length > lim && <button type="button" className={cx(s.pl, s.morePl)} onClick={() => setOpenRows(r => new Set(r).add(k))}>+ עוד {fmt(sibs.length - lim)}</button>}
                </div>
              </>
            ) : <div className={s.rootNote}>{p < 0 ? `כל ${fmt(N)} הצמתים בעץ יוצאים מכאן` : 'אין אחים רשומים בדור הזה'}</div>}
          </div>
        </li>
      )
    })
    // הנרשם אינו צומת בעץ — שלב אחרון על הציר, בלי ענפים.
    if (!selfIsNode && self) {
      const t = toneOf(self)
      steps.push(
        <li key="self" className={cx(s.step, s.self)} style={{ animationDelay: `${CH.length * 50}ms` }}>
          <div className={s.slb}><b className={s.num}>דור {self.generation}</b><small>הנרשם</small></div>
          <div className={s.rail}><i className={s[t]} /></div>
          <div>
            <div className={cx(s.mc, s[t])}>
              <span className={s.mtop}><span className={cx(s.mn, T[t])}>{fullName(self.name)}</span><span className={cx(s.chip, C[t])}>{t === 'ok' ? 'מאושר' : t === 'wait' ? 'ממתין' : 'חריג'}</span></span>
              <span className={s.mx}>עוד לא נוסף כצומת בעץ</span>
              <span className={s.tagMe}>הנרשם · הכרטסת הזאת</span>
            </div>
          </div>
          <div className={s.sibs} />
        </li>,
      )
    }
    map = (
      <section className={cx(s.card, s.map, !showSibs && s.hideSibs)}>
        <div className={s.mh}>
          <div>
            <h2>מפת המשפחה בעץ</h2>
            <p>הציר בזהב הוא הדרך מהחתם סופר עד המשפחה. בכל דור מופיע הענף שבשרשרת, ולידו הענפים המקבילים לו. הפס מראה את גודל הענף לעומת אחיו. לחיצה על שם פותחת אותו בעץ.</p>
          </div>
          <label className={s.sw}><input type="checkbox" checked={showSibs} onChange={e => setShowSibs(e.target.checked)} />הצג ענפים מקבילים</label>
        </div>
        <ol className={s.spine}>{steps}</ol>
      </section>
    )
  }

  return (
    <>
      <LineageChainView className={s.lc} gens={chainGens} onPick={pickGen} onContext={ctxGen} selectedGen={selectedGen}
        hint="לחיצה על דור פותחת את העץ באותו דור · קליק ימני: אשר / דחה / ערוך שם"
        aside={<section className={cx(s.card, s.tree)} id="lc-tree">{treeBody}</section>}
        after={map} />
      {/* ⚠️ מחוץ לתצוגה: היא container (container-type), ואלמנט fixed בתוכה ממוקם ביחס אליה ולא למסך */}
      {approveStart && (
        <ApproveLineageDialog start={approveStart} from={approveStart.nodeId ? 'card-ctx' : 'chip'}
          onClose={() => setApproveStart(null)}
          onDone={r => { setApproveStart(null); toast.success(approveSummary(r)); reload() }} />
      )}
      {menu && (() => {
        const i = menu.i
        const ok = tree != null && i != null && i >= 0
        const st = ok ? tree.S[i] : -1
        const name = ok ? tree.NM[i] : (sorted.find(g => g.generation === menu.gen)?.name ?? '')
        const gen = ok ? tree.G[i] : menu.gen
        const root = ok && tree.P[i] < 0
        const why = !canEdit ? 'אין הרשאת עריכה לעץ הדורות' : undefined
        return (
          <div className={s.ctx} role="menu" dir="rtl" onClick={e => e.stopPropagation()} onContextMenu={e => e.preventDefault()}
            style={{ left: 8, top: 8 }}
            ref={el => {
              if (!el) return
              const r = el.getBoundingClientRect()
              el.style.left = `${Math.max(8, Math.min(menu.x - r.width, window.innerWidth - r.width - 8))}px`
              el.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - r.height - 8))}px`
            }}>
            <div className={s.ctxH}><b className={ok ? T[TONE[st]] : undefined}>{name ? fullName(name) : 'דור'}</b><small>דור {gen ?? '?'}{ok ? ` · ${ST[st]}` : ''}</small></div>
            {!ok ? (
              <div className={s.ctxNote}>{!nodeId ? 'המשפחה לא משויכת לעץ הדורות.' : !tree ? 'העץ עוד נטען…' : 'הדור הזה עוד לא צומת בעץ, ולכן אין מה לאשר או לדחות בו.'}</div>
            ) : (
              <>
                <button type="button" role="menuitem" className={s.xok} disabled={saving || !canEdit || st === 1 || root} title={why}
                  onClick={() => { setMenu(null); void approveAt(i) }}><i>✓</i>{st === 2 ? 'בטל דחייה ואשר' : 'אשר'}</button>
                <button type="button" role="menuitem" className={s.xno} disabled={saving || !canEdit || st === 2 || root} title={why}
                  onClick={() => { setMenu(null); setRej({ i, reason: '' }) }}><i>✕</i>דחה, וכל מי שתחתיו נפסל</button>
                <button type="button" role="menuitem" disabled={saving || !canEdit || st === 0} title={why}
                  onClick={() => { setMenu(null); void returnPending(i) }}><i>↺</i>החזר לממתין</button>
                <button type="button" role="menuitem" disabled={saving || !canEdit || root} title={why}
                  onClick={() => { setMenu(null); setRen({ i, name: tree.NM[i] }) }}><i>✎</i>ערוך שם</button>
                <hr />
                <button type="button" role="menuitem" onClick={() => { setMenu(null); goScroll(i) }}><i>←</i>פתח בעץ</button>
              </>
            )}
          </div>
        )
      })()}
      {ren && tree && (
        <div className={s.dlgBg} onClick={() => { if (!saving) setRen(null) }}>
          <div className={s.dlg} role="dialog" aria-modal="true" aria-labelledby="lc-ren-t" dir="rtl" onClick={e => e.stopPropagation()}>
            <h2 id="lc-ren-t">עריכת שם · דור {tree.G[ren.i]}</h2>
            <p>{tree.DESC[ren.i] ? `השם יתעדכן בסדר הדורות של כל מי שמתחתיו (${fmt(tree.DESC[ren.i])}), ולא רק בכרטסת הזאת.` : 'השם יתעדכן בעץ הדורות ובכרטסת.'}</p>
            <label htmlFor="lc-rn">השם המלא</label>
            <input id="lc-rn" autoFocus maxLength={150} value={ren.name} disabled={saving}
              onChange={e => setRen({ ...ren, name: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') void saveName(); else if (e.key === 'Escape' && !saving) setRen(null) }} />
            <div className={s.dlgFoot}>
              <button type="button" className={s.okBtn} disabled={saving || ren.name.trim().length < 2 || ren.name.trim() === tree.NM[ren.i]} onClick={() => void saveName()}>
                {saving ? 'שומר…' : 'שמור שם'}
              </button>
              <button type="button" className={s.ghost} disabled={saving} onClick={() => setRen(null)}>ביטול</button>
            </div>
          </div>
        </div>
      )}
      {rej && tree && (
        <div className={s.dlgBg} onClick={() => { if (!saving) setRej(null) }}>
          <div className={s.dlg} role="dialog" aria-modal="true" aria-labelledby="lc-rej-t" dir="rtl" onClick={e => e.stopPropagation()}>
            <h2 id="lc-rej-t">לדחות את {fullName(tree.NM[rej.i])}?</h2>
            <p>{tree.DESC[rej.i] ? `גם ${fmt(tree.DESC[rej.i])} הצאצאים שמתחתיו ייפסלו.` : 'אין צאצאים מתחתיו.'} המשפחות שנרשמו תחתיו יראו את הסיבה בכניסה.</p>
            <label htmlFor="lc-rr">סיבת הדחייה (חובה)</label>
            <textarea id="lc-rr" maxLength={500} autoFocus placeholder="למשל: לא מופיע בקובץ המאושר" value={rej.reason} disabled={saving}
              onChange={e => setRej({ ...rej, reason: e.target.value })} />
            <div className={s.dlgFoot}>
              <button type="button" className={s.dng} disabled={saving || !rej.reason.trim()} onClick={() => void doReject()}>
                {saving ? 'דוחה…' : `✕ דחה${tree.DESC[rej.i] ? ' ואת כל צאצאיו' : ''}`}
              </button>
              <button type="button" className={s.ghost} disabled={saving} onClick={() => setRej(null)}>ביטול</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
