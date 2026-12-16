'use client'
import { useMemo, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { SEDARIM, dafLetters, rangeLabel, tractateByKey, tractatesOf } from '@/lib/shas/catalog'
import { checkRange } from '@/lib/shas/rules'
import { matchesLearner } from '@/lib/shas/admin'
import { api, type AdminLearner } from './types'

const INPUT = 'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none focus:ring-2 focus:ring-navy/15'
const LABEL = 'mb-1 block text-xs font-bold text-ink-soft'

/**
 * שיוך דפים ללומד. שני מצבים:
 *  - מכרטיס הלומד: learnerId קבוע, בוחרים מסכת (לפי סדר).
 *  - מלוח המסכת: tractateKey קבוע, מחפשים לומד קיים בשם או בת"ז.
 * from/to מוחזקים אצל ההורה, כדי שלחיצה על דף פנוי בלוח תמלא אותם.
 * ריק בשניהם = כל המסכת. הבדיקה (checkRange) זהה לזו שבשרת.
 */
export default function AssignForm({ learnerId, tractateKey, learners = [], from, to, onFrom, onTo, onDone }: {
  learnerId?: string
  tractateKey?: string
  learners?: AdminLearner[]
  from: string
  to: string
  onFrom: (v: string) => void
  onTo: (v: string) => void
  onDone: () => void | Promise<void>
}) {
  const toast = useToast()
  const [tractate, setTractate] = useState(tractateKey ?? '')
  const [picked, setPicked] = useState<AdminLearner | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; free?: string[] } | null>(null)

  const tr = tractateByKey(tractateKey ?? tractate)
  const who = learnerId ?? picked?.id ?? null
  const check = tr ? checkRange(tr.key, from, to) : null

  const matches = useMemo(() => {
    if (learnerId || picked || q.trim().length < 2) return []
    return learners.filter((l) => matchesLearner(l, q)).slice(0, 8)
  }, [learners, learnerId, picked, q])

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (!who) { setError({ text: 'יש לבחור לומד' }); return }
    if (!tr) { setError({ text: 'יש לבחור מסכת' }); return }
    if (check && !check.ok) { setError({ text: check.error }); return }
    setBusy(true)
    try {
      const r = await api<{ label: string; existing: boolean }>('/api/admin/shas/commitments', {
        method: 'POST', body: JSON.stringify({ learnerId: who, tractate: tr.key, from: from.trim(), to: to.trim() }),
      })
      toast.success(r.existing ? `כבר רשום: ${r.label}` : `נרשם: ${r.label}`)
      onFrom(''); onTo('')
      if (!learnerId) { setPicked(null); setQ('') }
      await onDone()
    } catch (err) {
      const data = (err as { data?: { freeLabels?: string[] } }).data
      setError({ text: err instanceof Error ? err.message : 'השמירה נכשלה', free: data?.freeLabels })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-xl border border-line bg-paper p-4">
      <p className="text-sm font-bold text-navy">שיוך דפים {tractateKey && tr ? `במסכת ${tr.name}` : ''}</p>

      {!learnerId && (
        <div>
          <label className={LABEL} htmlFor="shas-assign-q">לומד</label>
          {picked ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-navy/30 bg-white px-3 py-2 text-sm">
              <span><b className="text-navy">{picked.full_name ?? 'ללא שם'}</b> <span className="text-ink-soft ltr-num">{picked.id_number}</span></span>
              <button type="button" onClick={() => setPicked(null)} aria-label="החלפת לומד" className="text-ink-soft hover:text-navy"><X className="h-4 w-4" aria-hidden /></button>
            </div>
          ) : (
            <>
              <input id="shas-assign-q" className={INPUT} value={q} onChange={(e) => setQ(e.target.value)} placeholder="חיפוש לפי שם או ת״ז" autoComplete="off" />
              {matches.length > 0 && (
                <ul className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-line bg-white text-sm">
                  {matches.map((l) => (
                    <li key={l.id}>
                      <button type="button" onClick={() => { setPicked(l); setQ('') }} className="flex w-full flex-wrap justify-between gap-2 px-3 py-2 text-right hover:bg-sand">
                        <span className="font-medium text-ink">{l.full_name ?? 'ללא שם'}{l.city ? ` · ${l.city}` : ''}</span>
                        <span className="text-ink-soft ltr-num">{l.id_number}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {q.trim().length >= 2 && matches.length === 0 && <p className="mt-1 text-xs text-ink-soft">{'לא נמצא לומד. אפשר להוסיף לומד חדש בלשונית "לומדים".'}</p>}
            </>
          )}
        </div>
      )}

      {!tractateKey && (
        <div>
          <label className={LABEL} htmlFor="shas-assign-tr">מסכת</label>
          <select id="shas-assign-tr" className={INPUT} value={tractate} onChange={(e) => setTractate(e.target.value)}>
            <option value="">בחירת מסכת…</option>
            {SEDARIM.map((s) => (
              <optgroup key={s.key} label={`סדר ${s.name}`}>
                {tractatesOf(s.key).map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={LABEL} htmlFor="shas-assign-from">מדף</label>
          <input id="shas-assign-from" className={`${INPUT} ltr-num`} inputMode="numeric" value={from} onChange={(e) => onFrom(e.target.value.replace(/\D/g, ''))}
            placeholder={tr ? String(tr.firstDaf) : ''} />
        </div>
        <div>
          <label className={LABEL} htmlFor="shas-assign-to">עד דף</label>
          <input id="shas-assign-to" className={`${INPUT} ltr-num`} inputMode="numeric" value={to} onChange={(e) => onTo(e.target.value.replace(/\D/g, ''))}
            placeholder={tr ? String(tr.lastDaf) : ''} />
        </div>
      </div>
      {tr && (
        <p className="text-xs text-ink-soft">
          {check?.ok
            ? <>יירשם: <b className="text-navy">{rangeLabel(tr, check.from, check.to)}</b></>
            : <>במסכת {tr.name} דפים {tr.firstDaf}–{tr.lastDaf} ({dafLetters(tr.firstDaf)}–{dafLetters(tr.lastDaf)}). ריק = כל המסכת.</>}
        </p>
      )}

      {error && (
        <div role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error.text}
          {error.free && error.free.length > 0 && (
            <p className="mt-1 text-xs">פנויים: {error.free.slice(0, 10).join(' · ')}{error.free.length > 10 ? ` ועוד ${error.free.length - 10}` : ''}</p>
          )}
        </div>
      )}

      <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-lg bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy/90 disabled:opacity-60">
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} שיוך
      </button>
    </form>
  )
}
