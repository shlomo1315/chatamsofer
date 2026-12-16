'use client'
import { useMemo, useState } from 'react'
import Modal from '@/components/ui/Modal'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/Toast'
import { SEDARIM, dafCount, dafLetters, tractateByKey, tractatesOf, type Tractate } from '@/lib/shas/catalog'
import { dafOwners, percent, sourceLabel } from '@/lib/shas/admin'
import { sortCommitments } from '@/lib/shas/data'
import AssignForm from './AssignForm'
import { api, fmtDate, type AdminLearner, type BoardCommitment, type Overview } from './types'

// לשונית "לוח הש"ס": כרטיס לכל מסכת לפי הסדרים, ולחיצה פותחת את דפי המסכת, ההתחייבויות ושיוך ידני.
export default function ShasBoard({ overview, learners, canEdit, onChanged, onOpenLearner }: {
  overview: Overview
  learners: AdminLearner[]
  canEdit: boolean
  onChanged: () => Promise<void>
  onOpenLearner: (id: string) => void
}) {
  const [openKey, setOpenKey] = useState<string | null>(null)
  const coverage = useMemo(() => new Map(overview.coverage.map((c) => [c.key, c])), [overview.coverage])
  const open = tractateByKey(openKey)

  return (
    <div className="space-y-6">
      {SEDARIM.map((s) => {
        const list = tractatesOf(s.key)
        const taken = list.reduce((n, t) => n + (coverage.get(t.key)?.taken ?? 0), 0)
        const total = list.reduce((n, t) => n + dafCount(t), 0)
        return (
          <section key={s.key} aria-labelledby={`seder-${s.key}`}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`seder-${s.key}`} className="text-lg font-extrabold text-navy">סדר {s.name}</h2>
              <p className="text-xs text-ink-soft">{taken.toLocaleString('he-IL')} / {total.toLocaleString('he-IL')} דפים · {percent(taken, total)}%</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {list.map((t) => {
                const c = coverage.get(t.key)
                const n = c?.taken ?? 0
                const tot = dafCount(t)
                const done = n >= tot
                return (
                  <button key={t.key} type="button" onClick={() => setOpenKey(t.key)}
                    className={`rounded-lg border px-3 py-2.5 text-right transition hover:border-navy ${done ? 'border-navy/40 bg-navy/5' : 'border-line bg-white'}`}>
                    <span className="block text-sm font-bold text-ink">{t.name}</span>
                    <span className="mt-0.5 block text-xs text-ink-soft">{n} / {tot} דפים</span>
                    <span className="mt-2 block h-1.5 rounded-full bg-slate-100">
                      <span className="block h-full rounded-full bg-navy" style={{ width: `${percent(n, tot)}%` }} />
                    </span>
                  </button>
                )
              })}
            </div>
          </section>
        )
      })}

      {open && (
        <TractatePanel key={open.key} tractate={open} commitments={overview.commitments} learners={learners}
          canEdit={canEdit} onChanged={onChanged} onOpenLearner={(id) => { setOpenKey(null); onOpenLearner(id) }}
          onClose={() => setOpenKey(null)} />
      )}
    </div>
  )
}

function TractatePanel({ tractate: tr, commitments, learners, canEdit, onChanged, onOpenLearner, onClose }: {
  tractate: Tractate
  commitments: BoardCommitment[]
  learners: AdminLearner[]
  canEdit: boolean
  onChanged: () => Promise<void>
  onOpenLearner: (id: string) => void
  onClose: () => void
}) {
  const toast = useToast()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [cancelId, setCancelId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const rows = useMemo(() => sortCommitments(commitments.filter((c) => c.tractate === tr.key)), [commitments, tr.key])
  const owners = useMemo(() => dafOwners(tr, rows), [tr, rows])
  const dafim = useMemo(() => Array.from({ length: dafCount(tr) }, (_, i) => tr.firstDaf + i), [tr])
  const toCancel = rows.find((r) => r.id === cancelId)

  // לחיצה על דף פנוי: הראשונה קובעת "מדף", השנייה "עד דף"
  const pickDaf = (d: number) => {
    if (from && !to && d >= Number(from)) { setTo(String(d)); return }
    setFrom(String(d))
    setTo('')
  }

  async function cancel() {
    if (!cancelId) return
    setBusy(true)
    try {
      await api(`/api/admin/shas/commitments?id=${encodeURIComponent(cancelId)}`, { method: 'DELETE' })
      toast.success('ההתחייבות בוטלה')
      setCancelId(null)
      await onChanged()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'הביטול נכשל')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`מסכת ${tr.name} · ${owners.size} / ${dafim.length} דפים נלקחו`} size="xl">
      <div className="space-y-5">
        <div>
          <p className="mb-2 text-xs text-ink-soft">
            <span className="inline-block h-3 w-3 rounded-sm bg-navy align-middle" /> נלקח
            <span className="mr-3 inline-block h-3 w-3 rounded-sm border border-line bg-white align-middle" /> פנוי
            {canEdit && ' · לחיצה על דף פנוי ממלאת את טופס השיוך'}
          </p>
          <div className="flex flex-wrap gap-1" dir="rtl">
            {dafim.map((d) => {
              const o = owners.get(d)
              const chosen = !o && from && Number(from) <= d && d <= Number(to || from)
              return o ? (
                <span key={d} title={`דף ${dafLetters(d)} · ${o.learner_name ?? 'ללא שם'} · ${o.label}`}
                  className="grid h-8 w-9 place-items-center rounded bg-navy text-[11px] font-bold text-white">{dafLetters(d)}</span>
              ) : (
                <button key={d} type="button" disabled={!canEdit} onClick={() => pickDaf(d)} title={`דף ${dafLetters(d)} · פנוי`}
                  className={`grid h-8 w-9 place-items-center rounded border text-[11px] ${chosen ? 'border-gold bg-gold/20 font-bold text-navy' : 'border-line bg-white text-ink-soft hover:border-navy'} disabled:cursor-default`}>
                  {dafLetters(d)}
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <h3 className="mb-2 text-sm font-bold text-navy">מי לקח ({rows.length})</h3>
          {rows.length === 0 ? (
            <p className="rounded-lg bg-paper px-3 py-4 text-center text-sm text-ink-soft">עדיין לא נלקחו דפים במסכת זו</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line bg-white">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <button type="button" onClick={() => onOpenLearner(r.learner_id)} className="font-bold text-navy hover:underline">
                      {r.learner_name ?? 'ללא שם'}
                    </button>
                    <span className="mr-2 text-ink-soft ltr-num">{r.learner_id_number ?? ''}</span>
                    <p className="text-xs text-ink-soft">{r.label} · {sourceLabel(r.source)} · {fmtDate(r.created_at)}</p>
                  </div>
                  {canEdit && (
                    <button type="button" onClick={() => setCancelId(r.id)} className="rounded-lg border border-rose-200 px-3 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50">
                      ביטול
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {canEdit && owners.size < dafim.length && (
          <AssignForm tractateKey={tr.key} learners={learners} from={from} to={to} onFrom={setFrom} onTo={setTo} onDone={onChanged} />
        )}
      </div>

      <ConfirmDialog open={!!toCancel} danger title="ביטול התחייבות" confirmLabel={busy ? 'מבטל…' : 'ביטול ההתחייבות'} cancelLabel="חזרה"
        message={toCancel ? <>לבטל את <b>{toCancel.label}</b> של {toCancel.learner_name ?? 'הלומד'}? הדפים יחזרו להיות פנויים.</> : ''}
        onConfirm={() => { if (!busy) void cancel() }} onCancel={() => setCancelId(null)} />
    </Modal>
  )
}
