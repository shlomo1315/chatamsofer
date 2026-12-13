'use client'

// ─────────────────────────────────────────────────────────────────────────────
// 🔴 חלונית האישור האחידה (13.12) — אותה חלונית בעץ החדש, ב"אישור יחוס" בכרטסת,
// בעץ הקטן שבכרטסת ובצ'יפ של דור בכרטסת. התצוגה והביצוע מגיעים מאותו שרת
// (/api/admin/lineage/approve-unified → lib/lineageApproveUnified), כך שמה
// שרואים כאן הוא בדיוק מה שיקרה.
//
//   • "שים לב: באישור זה יאושרו גם הדורות: …" — האדם וכל מי שמעליו.
//   • כפילות בשרשרת → מתאחדת (רמה A לבד, השאר בסימון).
//   • דור שנפסל → חוסם.
//   • אב בדורות 2–5 שלא בקובץ המאושר → מסומן באדום. רק מנהל, בסימון מפורש.
// ─────────────────────────────────────────────────────────────────────────────

import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Ban, CheckCircle2, Loader2 } from 'lucide-react'
import { SmartMergeList, type SmartMergeView } from './SmartMergeList'

export interface ApproveStart { nodeId?: string | null; beneficiaryId?: string | null; generation?: number | null }

interface Step { id: string; name: string; generation: number; isSelf: boolean; outsideRef: boolean }
interface Preview {
  startId: string | null
  selfId: string | null
  steps: Step[]
  merges: (SmartMergeView & { selected?: boolean })[]
  rejected: { id: string; name: string }[]
  outside: { id: string; name: string; generation: number }[]
  refMissing: { id: string; name: string; generation: number; isSelf: boolean }[]
  alreadyApproved: boolean
  deepUnder: number
  isAdmin: boolean
}
export interface ApproveResult {
  batchId?: string
  selfId?: string
  ids: string[]
  changed: number
  merged: number
  released: number
  /** כבר היה מאושר — לא אושר דבר חדש. */
  already?: boolean
}

const qs = (s: ApproveStart, accept: Set<string>) => {
  const p = new URLSearchParams()
  if (s.nodeId) p.set('nodeId', s.nodeId)
  if (s.beneficiaryId) p.set('beneficiaryId', s.beneficiaryId)
  if (s.generation != null) p.set('generation', String(s.generation))
  if (accept.size) p.set('accept', [...accept].join(','))
  return p.toString()
}

/** הודעת סיכום אחידה אחרי אישור — לכל המסכים. */
export function approveSummary(r: ApproveResult, name?: string): string {
  if (r.already) return `${name ? `${name}: ` : ''}כבר מאושר`
  const up = Math.max(r.changed - 1, 0)
  const parts = [`אושר${name ? ` ${name}` : ''}${up ? ` ועוד ${up} ${up === 1 ? 'דור' : 'דורות'} מעליו` : ''}`]
  if (r.merged) parts.push(`${r.merged} כפילויות אוחדו`)
  if (r.released) parts.push(`${r.released} ${r.released === 1 ? 'משפחה יצאה' : 'משפחות יצאו'} מבדיקה מעמיקה`)
  return parts.join(' · ')
}

export function ApproveLineageDialog({ start, from, title, confirmLabel, onClose, onDone, allowAlready, initialAccept }: {
  start: ApproveStart
  /** מאיזה מסך (נרשם ביומן): new-tree / beneficiary / branch / chip */
  from: string
  title?: string
  confirmLabel?: string
  onClose: () => void
  onDone: (r: ApproveResult) => void
  /** כשהכול כבר מאושר: להמשיך בכל זאת (למשל אישור המשפחה בכרטסת). */
  allowAlready?: boolean
  /** כפילויות שכבר סומנו לאיחוד במסך שפתח את החלונית. */
  initialAccept?: string[]
}) {
  const [data, setData] = useState<Preview | null>(null)
  const [err, setErr] = useState('')
  const [accept, setAccept] = useState<Set<string>>(() => new Set(initialAccept ?? []))
  const [confirmOutside, setConfirmOutside] = useState(false)
  const [busy, setBusy] = useState(false)

  // ⚠️ start מגיע לרוב כאובייקט חדש בכל רינדור — התלות היא בתוכן, לא בזהות
  // (אחרת הטעינה רצה בלולאה, ראו render-loop-array-identity).
  const startKey = JSON.stringify({ n: start.nodeId ?? null, b: start.beneficiaryId ?? null, g: start.generation ?? null })
  const load = useCallback(async (acc: Set<string>) => {
    const s = JSON.parse(startKey) as { n: string | null; b: string | null; g: number | null }
    try {
      const r = await fetch(`/api/admin/lineage/approve-unified?${qs({ nodeId: s.n, beneficiaryId: s.b, generation: s.g }, acc)}`, { cache: 'no-store' })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j) { setErr(j?.error ?? 'שגיאה בטעינת התצוגה'); return }
      setData(j as Preview); setErr('')
    } catch { setErr('שגיאת רשת') }
  }, [startKey])
  // eslint-disable-next-line react-hooks/exhaustive-deps -- טעינה ראשונה בלבד, עם הסימון ההתחלתי
  useEffect(() => { void Promise.resolve().then(() => load(new Set(initialAccept ?? []))) }, [load])

  const toggle = (key: string) => {
    const nx = new Set(accept)
    if (nx.has(key)) nx.delete(key); else nx.add(key)
    setAccept(nx)
    void load(nx)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const self = data?.steps.find(s => s.isSelf)
  const ancestors = data?.steps.filter(s => !s.isSelf) ?? []
  const blockedRejected = !!data?.rejected.length
  const needsOutside = !!data?.outside.length
  const blocked = blockedRejected || (needsOutside && !(data?.isAdmin && confirmOutside))
  const nothing = !!data?.alreadyApproved

  async function go() {
    if (!data) return
    if (nothing) { onDone({ ids: [], changed: 0, merged: 0, released: 0, already: true }); return }
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/admin/lineage/approve-unified', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...start, acceptMerges: [...accept], confirmOutside, from }),
      })
      const j = await r.json().catch(() => null)
      if (!r.ok) {
        if (j?.code === 'already') { onDone({ ids: [], changed: 0, merged: 0, released: 0, already: true }); return }
        setErr(j?.error ?? 'האישור נכשל'); setBusy(false); void load(accept); return
      }
      onDone(j as ApproveResult)
    } catch { setErr('שגיאת רשת'); setBusy(false) }
  }

  return (
    <div className="dlg-backdrop" dir="rtl" onClick={() => !busy && onClose()}>
      <div className="relative w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
        onClick={e => e.stopPropagation()}>
        <div className="mb-3 flex items-start gap-2.5">
          <AlertTriangle size={20} className="mt-0.5 shrink-0 text-amber-500" />
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">
              {title ?? (self ? `אישור ${self.name}` : 'אישור בסדר הדורות')}
              {self && <span className="mr-1.5 text-[11px] font-medium text-slate-400">דור {self.generation}</span>}
            </h2>
            {data && !nothing && ancestors.length > 0 && (
              <p className="mt-1 text-[12.5px] leading-relaxed text-slate-600">
                <strong>שים לב:</strong> באישור זה יאושרו גם <strong>{ancestors.length} {ancestors.length === 1 ? 'הדור שמעליו' : 'הדורות שמעליו'}</strong>.
                הדורות שמתחתיו לא משתנים.
              </p>
            )}
          </div>
        </div>

        {!data && !err && <div className="flex items-center gap-2 py-6 text-sm text-slate-500"><Loader2 size={16} className="animate-spin" /> בודק מה יאושר…</div>}
        {err && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-[12.5px] text-red-700">{err}</p>}

        {data && (
          <>
            {nothing && (
              <p className="mb-4 flex items-center gap-2 rounded-xl bg-green-50 px-3 py-2.5 text-[12.5px] text-green-800">
                <CheckCircle2 size={16} /> {data.startId ? 'כל הדורות בשרשרת כבר מאושרים.' : 'המשפחה לא משויכת לעץ הדורות, ולכן אין דורות לאשר.'}
              </p>
            )}

            {blockedRejected && (
              <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-[12.5px] text-red-800">
                <p className="flex items-center gap-1.5 font-bold"><Ban size={15} /> אי אפשר לאשר: יש בשרשרת דור שנפסל</p>
                <ul className="mt-1 list-disc pr-5">{data.rejected.map(r => <li key={r.id}>{r.name}</li>)}</ul>
                <p className="mt-1 text-red-700">כדי לאשר, צריך קודם להחזיר אותו לממתין בעץ הדורות.</p>
              </div>
            )}

            {needsOutside && (
              <div className="mb-4 rounded-xl border border-orange-200 bg-orange-50 p-3 text-[12.5px] text-orange-900">
                <p className="font-bold">דורות שלא נמצאים בקובץ המאושר של הרב שמרלר</p>
                <ul className="mt-1 list-disc pr-5">{data.outside.map(o => <li key={o.id}>דור {o.generation} · {o.name}</li>)}</ul>
                {data.isAdmin ? (
                  <label className="mt-2 flex cursor-pointer items-start gap-2 font-medium">
                    <input type="checkbox" className="mt-0.5" checked={confirmOutside} disabled={busy}
                      onChange={e => setConfirmOutside(e.target.checked)} />
                    אני מאשר במפורש גם את הדורות האלה. הם ייכנסו לקובץ המאושר.
                  </label>
                ) : (
                  <p className="mt-1">רק מנהל יכול לאשר דורות שאינם בקובץ המאושר.</p>
                )}
              </div>
            )}

            <SmartMergeList merges={data.merges} accept={accept} onToggle={toggle} disabled={busy} />

            {!nothing && data.steps.length > 0 && (
              <>
                <p className="mb-1.5 text-[11px] font-bold text-slate-500">כל מי שיאושר, לפי הסדר:</p>
                <ol className="mb-4 overflow-hidden rounded-xl border border-slate-200">
                  {data.steps.map((s, i) => (
                    <li key={s.id}
                      className={`flex items-center gap-2 px-3 py-2 text-[12.5px] ${i % 2 ? 'bg-slate-50/60' : 'bg-white'} ${s.isSelf ? 'font-bold text-navy-dark' : 'text-slate-700'}`}>
                      <span className="w-14 shrink-0 text-[11px] text-slate-400">דור {s.generation}</span>
                      <span className="min-w-0 flex-1 truncate">{s.name}</span>
                      {s.outsideRef && <span className="shrink-0 rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold text-orange-800">לא בקובץ המאושר</span>}
                      {s.isSelf && <span className="shrink-0 rounded-full bg-gold-soft px-2 py-0.5 text-[10px] font-bold text-navy-dark">הנבחר</span>}
                    </li>
                  ))}
                </ol>
              </>
            )}

            {!nothing && data.refMissing.length > 0 && (
              <div className="mb-4 rounded-xl bg-emerald-50 px-3 py-2 text-[12.5px] text-emerald-900">
                <p className="font-bold">ייכנסו לקובץ המאושר:</p>
                <ul className="mt-1 list-disc pr-5">{data.refMissing.map(m => <li key={m.id}>דור {m.generation} · {m.name}</li>)}</ul>
              </div>
            )}

            {data.deepUnder > 0 && (
              <p className="mb-4 rounded-xl bg-sky-50 px-3 py-2 text-[12.5px] text-sky-900">
                {data.deepUnder === 1 ? 'משפחה אחת בבדיקה מעמיקה רשומה' : `${data.deepUnder} משפחות בבדיקה מעמיקה רשומות`} תחתיו.
                מיד אחרי האישור הן ייבדקו מחדש. מי שכל הדורות שלו תקינים יעבור ל&quot;ממתין לאישור ראשוני&quot;.
              </p>
            )}
          </>
        )}

        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={busy}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50">
            ביטול
          </button>
          <button onClick={() => void go()} disabled={busy || !data || blocked || (nothing && !allowAlready)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-green-700 disabled:opacity-50">
            {busy && <Loader2 size={13} className="animate-spin" />}
            {confirmLabel ?? (nothing ? 'המשך' : data && data.steps.length > 1 ? `אשר את כל ${data.steps.length} הדורות` : data && !data.steps.length && data.refMissing.length ? 'הכנס לקובץ המאושר' : 'אשר')}
            {data?.merges.some(m => m.allowed && (m.auto || accept.has(m.key))) && ' ואחד כפילויות'}
          </button>
        </div>
      </div>
    </div>
  )
}
