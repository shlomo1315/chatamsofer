'use client'
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { ApproveLineageDialog, approveSummary } from '@/components/lineage/ApproveLineageDialog'
import { genColor, asGenStatus } from '@/lib/lineageDeviation'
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

/** שם מלא בלי התואר שבתחילתו; החתם סופר — "מרן החתם סופר". */
export const fullName = (n: string) => /^מרן החתם סופר/.test(n.trim())
  ? 'מרן החתם סופר'
  : n.trim().replace(/^(מרן|רבי|הרב|הרה"ג|הגה"צ)\s+/, '')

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
  const [approveGen, setApproveGen] = useState<number | null>(null)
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

  // החזרת דור לממתין — בעץ עצמו (אותה פעולה כמו בעץ הדורות החדש).
  const returnPending = async (g: number, name: string) => {
    if (!window.confirm(`להחזיר את ${name} (דור ${g}) לממתין בעץ הדורות?
מאושרים שמתחתיו יחזרו גם הם לממתין. דורות מהקובץ המאושר לא יורדים.`)) return
    setSaving(true)
    try {
      const pv = await fetch(`/api/admin/lineage/approve-unified?beneficiaryId=${encodeURIComponent(beneficiaryId)}&generation=${g}`, { cache: 'no-store' })
      const pj = await pv.json().catch(() => null) as { startId?: string | null } | null
      if (!pj?.startId) { toast.error('הדור לא נמצא בעץ'); return }
      const r = await fetch('/api/admin/lineage/new-tree', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'pending', nodeId: pj.startId }),
      })
      const j = await r.json().catch(() => null) as { error?: string; keptProtected?: number } | null
      if (!r.ok) { toast.error(j?.error ?? 'הפעולה נכשלה'); return }
      toast.success(j?.keptProtected ? `${name} חזר לממתין. ${j.keptProtected} דורות מהקובץ המאושר נשארו מאושרים` : `${name} חזר לממתין`)
      setReloadKey(k => k + 1); router.refresh()
    } catch { toast.error('שגיאת רשת') } finally { setSaving(false) }
  }

  // ── סרגל ──
  const ruler = (
    <div className={s.ruler} style={{ gridTemplateColumns: `repeat(${sorted.length},minmax(0,1fr))`, maxWidth: sorted.length * 130 } as CSSProperties}>
      {sorted.map(g => {
        const t = toneOf(g), me = g.generation === selfGen
        return (
          <button key={g.generation} type="button" title={`${g.name} · לחצו לפתיחת העץ בדור ${g.generation}`}
            className={cx(s.rs, s[t], me && s.self, selectedGen === g.generation && s.sel)} onClick={() => pickGen(g.generation)}>
            <span className={cx(s.dot, s.num)}>{g.generation}</span>
            <span className={cx(s.rnm, T[t])}>{fullName(g.name)}</span>
            {me && <span className={s.tagMe}>הנרשם · הכרטסת הזאת</span>}
          </button>
        )
      })}
    </div>
  )

  // ── רשימה ──
  const list = sorted.map(g => {
    const t = toneOf(g), me = g.generation === selfGen
    const label = t === 'ok' ? 'מאושר' : t === 'wait' ? 'ממתין' : g.status === 'rejected' ? 'נדחה' : 'חריג'
    return (
      <button key={g.generation} type="button" onClick={() => pickGen(g.generation)}
        className={cx(s.row, s[t], me && s.self, !me && selectedGen === g.generation && s.sel)}>
        <span className={cx(s.gd, s.num)}>{g.generation}</span>
        <span>
          <span className={cx(s.rowNm, T[t])}>{fullName(g.name)}</span>
          {me && <><br /><span className={s.tagMe}>הנרשם · הכרטסת הזאת</span></>}
        </span>
        <span className={s.chips}>
          {g.relation === 'son_in_law' && <span className={cx(s.chip, s.claw)}>חתן</span>}
          <span className={cx(s.chip, C[t])}>{label}</span>
        </span>
      </button>
    )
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
      <button key={x} type="button" onClick={() => go(x)} className={cx(s.nd, s[tone(x)], me && s.me, ONP.has(x) && s.op)}>
        <span className={s.ndT}>
          <span className={cx(s.ndN, !me && T[tone(x)])}>{fullName(NM[x])}</span>
          <span className={s.ndX}> · דור {G[x]}{R[x] === 2 ? ' · חתן' : ''}{K[x].length ? ` · ${fmt(K[x].length)} ילדים` : ''}</span>
          {/* ⚠️ בכרטיס צר (ילדים) התווית יורדת לשורה משלה — לידה היא נחתכה */}
          {!me && ONP.has(x) && <span className={s.pathLine}><span className={s.path}>{isSelfNode(x) ? 'המשפחה הזאת' : 'בשרשרת המשפחה'}</span></span>}
        </span>
        {me && ONP.has(x) && <span className={s.path}>{isSelfNode(x) ? 'המשפחה הזאת' : 'בשרשרת המשפחה'}</span>}
        <span className={cx(s.chip, C[tone(x)])}>{ST[S[x]]}</span>
      </button>
    )
    const chip = (x: number) => (
      <button key={x} type="button" title={ST[S[x]]} onClick={() => go(x)} className={cx(s.tc, T[tone(x)], ONP.has(x) && s.op)}>{fullName(NM[x])}</button>
    )
    const onChain = ONP.has(i) && G[i] > 1
    treeBody = (
      <>
        <div className={s.th}>
          <span className={cx(s.gtag, s.num)}>דור {G[i]}</span>
          <h2 className={T[tone(i)]}>{fullName(NM[i])}</h2>
          <span className={s.acts}>
            {onChain && S[i] !== 1 && <button type="button" className={s.okBtn} disabled={saving} onClick={() => setApproveGen(G[i])}>אשר דור זה</button>}
            {onChain && S[i] === 1 && <button type="button" className={s.ghost} disabled={saving} onClick={() => void returnPending(G[i], NM[i])}>{saving ? 'מחזיר…' : 'החזר לממתין'}</button>}
            {i !== tree.me && <button type="button" className={s.ghost} onClick={() => go(tree.me)}>חזרה למשפחה הזאת</button>}
          </span>
        </div>
        <div className={s.bc}>
          {path.map((x, k) => (
            <span key={x}>{k > 0 && '› '}<button type="button" className={T[tone(x)]} onClick={() => go(x)}>{fullName(NM[x])}{isSelfNode(x) ? ' (הנרשם)' : ''}</button></span>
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
            <button type="button" className={cx(s.mc, s[t], i === shown && s.open)} onClick={() => goScroll(i)}>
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
                    <button key={x} type="button" title={`${NM[x]} · ${ST[S[x]]}`} onClick={() => goScroll(x)}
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
    <div className={s.lc} dir="rtl">
      <section className={cx(s.card, s.sec)}>
        <p className={s.lead}>משפחה זו הינה <b>דור {selfGen}</b> למרן החתם סופר זיע&quot;א</p>
        <p className={s.sub}>להלן סדר הדורות:</p>
        <div className={s.legend}>
          <span><i style={{ background: 'var(--ok)' }} />מאושר</span>
          <span><i style={{ background: 'var(--wait)' }} />ממתין לאישור</span>
          <span><i style={{ background: 'var(--no)' }} />נדחה / חריג</span>
          <span className={s.hint}>לחיצה על דור פותחת את העץ באותו דור</span>
        </div>
        {ruler}
      </section>

      <div className={s.duo}>
        <section className={cx(s.card, s.lst)}><h3 className={s.h3}>הדורות, מלמעלה למטה</h3>{list}</section>
        <section className={cx(s.card, s.tree)} id="lc-tree">{treeBody}</section>
      </div>

      {map}

      {approveGen != null && (
        <ApproveLineageDialog start={{ beneficiaryId, generation: approveGen }} from="chip"
          onClose={() => setApproveGen(null)}
          onDone={r => { setApproveGen(null); toast.success(approveSummary(r)); setReloadKey(k => k + 1); router.refresh() }} />
      )}
    </div>
  )
}
