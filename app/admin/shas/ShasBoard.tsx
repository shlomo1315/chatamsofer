'use client'
import { useState } from 'react'
import { Search } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import { SEDARIM, dafCount, rangeLabel, sederByKey, tractateByKey, tractatesOf, type Tractate } from '@/lib/shas/catalog'
import {
  dafOwners, dafPlain, dafimText, freeRangesText, percent, rangeText, shortName, sourceLabel, tractateState, type TractateState,
} from '@/lib/shas/admin'
import type { TractateCoverage } from '@/lib/shas/data'
import { FREE, hebDate, shortDate, type AdminLearner, type BoardCommitment, type Overview } from './types'

// לשונית "לוח הש"ס" — 26.12 (שמרלר): חזרה לתצוגה לפי מסכתות. כרטיס לכל מסכת לפי הסדרים, עם כמה דפים
// כבר נלקחו ופס התקדמות. לחיצה על מסכת פותחת חלון עם הדפים שלה: פנוי, או שם מי שלקח.
// אין כאן שיוך — רק צפייה וביטול עם סיבה.

type ListFilter = 'all' | 'free' | 'done'
type DafFilter = 'all' | 'free' | 'taken'

const SEG = 'inline-flex overflow-hidden rounded-lg border border-line-strong bg-white'
const segBtn = (on: boolean) =>
  `border-s border-line px-3 py-2 text-[13px] first:border-s-0 ${on ? 'bg-navy font-bold text-white' : 'font-medium text-ink hover:bg-sand'}`

const STATE_BADGE: Record<TractateState, { label: string; cls: string }> = {
  empty: { label: 'פנויה כולה', cls: FREE.box },
  partial: { label: 'חלקית', cls: 'border-[#D3DEF0] bg-[#EAF0FA] text-[#25406E]' },
  done: { label: 'הושלמה', cls: 'border-[#E9D9AE] bg-gold-soft text-[#6E4F10]' },
}

export function StateBadge({ state }: { state: TractateState }) {
  const b = STATE_BADGE[state]
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-extrabold ${b.cls}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />{b.label}
    </span>
  )
}

export default function ShasBoard({ overview, learners, canEdit, locked, onOpenLearner, onCancel }: {
  overview: Overview
  learners: AdminLearner[]
  canEdit: boolean
  /** חלון אחר (ביטול לימוד) פתוח מעל חלון המסכת — Esc סוגר רק אותו */
  locked: boolean
  onOpenLearner: (id: string) => void
  onCancel: (commitmentId: string) => void
}) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<ListFilter>('all')
  const [openKey, setOpenKey] = useState<string | null>(null)

  const coverage = new Map(overview.coverage.map((c) => [c.key, c]))
  const covOf = (key: string): TractateCoverage =>
    coverage.get(key) ?? { key, taken: 0, total: dafCount(tractateByKey(key)!), free: [] }

  const query = q.trim()
  const passes = (key: string, name: string) => {
    const st = tractateState(covOf(key))
    return (filter === 'all' || (filter === 'free' && st !== 'done') || (filter === 'done' && st === 'done')) &&
      (!query || name.includes(query))
  }
  const sections = SEDARIM.map((s) => ({ seder: s, all: tractatesOf(s.key), list: tractatesOf(s.key).filter((t) => passes(t.key, t.name)) }))
    .filter((x) => x.list.length)
  const open = tractateByKey(openKey ?? '')

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[200px] max-w-sm flex-1">
          <span className="sr-only">חיפוש מסכת</span>
          <Search className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="חיפוש מסכת"
            className="w-full rounded-lg border border-line-strong bg-white py-2 pl-3 pr-9 text-sm text-ink focus:border-navy focus:outline-none" />
        </label>
        <div className={SEG} role="group" aria-label="סינון מסכתות">
          {([['all', 'כל המסכתות'], ['free', 'יש בהן דפים פנויים'], ['done', 'הושלמו']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={segBtn(filter === k)}>{label}</button>
          ))}
        </div>
      </div>

      {sections.map(({ seder, all, list }) => {
        const taken = all.reduce((n, t) => n + covOf(t.key).taken, 0)
        const total = all.reduce((n, t) => n + covOf(t.key).total, 0)
        return (
          <section key={seder.key} aria-labelledby={`seder-${seder.key}`}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={`seder-${seder.key}`} className="text-lg font-extrabold text-navy">סדר {seder.name}</h2>
              <p className="text-xs text-ink-soft">נלקחו {taken.toLocaleString('he-IL')} מתוך {dafimText(total)}</p>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
              {list.map((t) => <TractateTile key={t.key} name={t.name} cov={covOf(t.key)} onOpen={() => setOpenKey(t.key)} />)}
            </div>
          </section>
        )
      })}
      {!sections.length && <p className="rounded-xl border border-line bg-white px-4 py-8 text-center text-sm text-ink-soft">לא נמצאו מסכתות</p>}

      {open && (
        <TractatePanel key={open.key} tractate={open} cov={covOf(open.key)} commitments={overview.commitments} learners={learners}
          canEdit={canEdit} onCancel={onCancel} onClose={() => { if (!locked) setOpenKey(null) }}
          onOpenLearner={(id) => { setOpenKey(null); onOpenLearner(id) }} />
      )}
    </div>
  )
}

function TractateTile({ name, cov, onOpen }: { name: string; cov: TractateCoverage; onOpen: () => void }) {
  const state = tractateState(cov)
  const left = cov.total - cov.taken
  return (
    <button type="button" onClick={onOpen}
      className={`rounded-xl border px-3.5 py-3 text-right transition hover:border-navy ${state === 'done' ? 'border-[#E9D9AE] bg-gold-soft' : 'border-line bg-white'}`}>
      <span className="block text-base font-extrabold text-navy">{name}</span>
      <span className="mt-0.5 block text-sm tabular-nums text-ink">
        {state === 'empty' ? dafimText(cov.total) : <>נלקחו <b>{cov.taken}</b> מתוך {cov.total}</>}
      </span>
      <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#F3EEE2]" aria-hidden>
        <span className={`block h-full rounded-full ${state === 'done' ? 'bg-gold' : 'bg-navy'}`} style={{ width: `${percent(cov.taken, cov.total)}%` }} />
      </span>
      <span className={`mt-1.5 block text-xs font-bold ${state === 'done' ? 'text-[#6E4F10]' : FREE.text}`}>
        {state === 'done' ? 'הושלמה' : state === 'empty' ? 'פנויה כולה' : left === 1 ? 'נשאר דף אחד' : `נשארו ${left}`}
      </span>
    </button>
  )
}

function TractatePanel({ tractate: tr, cov, commitments, learners, canEdit, onOpenLearner, onCancel, onClose }: {
  tractate: Tractate
  cov: TractateCoverage
  commitments: BoardCommitment[]
  learners: AdminLearner[]
  canEdit: boolean
  onOpenLearner: (id: string) => void
  onCancel: (commitmentId: string) => void
  onClose: () => void
}) {
  const [dafFilter, setDafFilter] = useState<DafFilter>('all')
  const byLearner = new Map(learners.map((l) => [l.id, l]))
  const state = tractateState(cov)
  const freeCount = cov.total - cov.taken
  const rows = commitments.filter((c) => c.tractate === tr.key).sort((a, b) => a.from_daf - b.from_daf)
  const owners = dafOwners(tr, rows)
  const learnerCount = new Set(rows.map((r) => r.learner_id)).size

  const dafs: React.ReactNode[] = []
  for (let d = tr.firstDaf; d <= tr.lastDaf; d++) {
    const c = owners.get(d)
    if ((dafFilter === 'free' && c) || (dafFilter === 'taken' && !c)) continue
    dafs.push(c ? (
      <TakenDaf key={d} daf={d} c={c} city={byLearner.get(c.learner_id)?.city ?? null} onOpen={() => onOpenLearner(c.learner_id)} />
    ) : (
      <div key={d} title={`דף ${rangeText(d, d)} · פנוי`}
        className={`flex min-h-[54px] min-w-0 flex-col gap-0.5 rounded-lg border px-2.5 py-1.5 ${FREE.box}`}>
        <span className="text-[15px] font-black leading-tight">{dafPlain(d)}</span>
        <span className="text-xs font-bold">פנוי</span>
      </div>
    ))
  }

  return (
    <Modal open onClose={onClose} title={`מסכת ${tr.name}`} size="xl">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">
          סדר {sederByKey(tr.seder)?.name} · דפים {rangeText(tr.firstDaf, tr.lastDaf)} · {dafimText(cov.total)}
        </p>
        <StateBadge state={state} />
      </div>

      <div className="mb-3.5 mt-4 grid grid-cols-3 gap-2.5">
        <Stat value={freeCount} label="דפים פנויים" free />
        <Stat value={cov.taken} label="דפים נלקחו" />
        <Stat value={learnerCount} label={learnerCount === 1 ? 'לומד' : 'לומדים'} />
      </div>

      {state !== 'done' && (
        <p className="mb-4 rounded-lg border border-dashed border-[#B9D8C2] bg-[#EAF4EC] px-3.5 py-2.5 text-sm leading-relaxed text-ink">
          <b className={FREE.text}>הדפים הפנויים:</b> {state === 'empty' ? 'כל המסכת' : freeRangesText(cov.free)}
        </p>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className={SEG} role="group" aria-label="אילו דפים להציג">
          {([['all', 'כל הדפים'], ['free', 'רק הפנויים'], ['taken', 'רק הנלקחים']] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={dafFilter === k} onClick={() => setDafFilter(k)} className={segBtn(dafFilter === k)}>{label}</button>
          ))}
        </div>
        <div className="flex gap-4 text-xs text-ink-soft sm:ms-auto">
          <span><i className={`me-1.5 inline-block h-3.5 w-3.5 rounded border align-[-3px] ${FREE.box}`} />פנוי</span>
          <span><i className="me-1.5 inline-block h-3.5 w-3.5 rounded border border-line-strong bg-[#F3EEE2] align-[-3px]" />נלקח · שם הלומד</span>
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1.5 sm:grid-cols-[repeat(auto-fill,minmax(88px,1fr))]" aria-label={`דפי מסכת ${tr.name}`}>
        {dafs.length ? dafs : (
          <p className="col-span-full py-3 text-sm text-ink-soft">
            {dafFilter === 'free' ? 'אין דפים פנויים במסכת זו' : 'עדיין לא נלקחו דפים במסכת זו'}
          </p>
        )}
      </div>

      <h3 className="mb-2 mt-5 text-sm font-extrabold text-navy">מי לקח ({rows.length})</h3>
      {rows.length ? (
        <ul className="divide-y divide-[#F3EEE2] rounded-xl border border-line bg-white">
          {rows.map((c) => {
            const city = byLearner.get(c.learner_id)?.city
            return (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                <div className="min-w-0">
                  <button type="button" onClick={() => onOpenLearner(c.learner_id)} className="font-extrabold text-navy hover:underline">
                    {c.learner_name ?? 'ללא שם'}
                  </button>
                  <span className="text-ink"> · {rangeLabel(tr, c.from_daf, c.to_daf)}</span>
                  <p className="text-xs text-ink-faint">
                    {dafimText(c.to_daf - c.from_daf + 1)}{city ? ` · ${city}` : ''} · {sourceLabel(c.source)} · {hebDate(c.created_at)} ({shortDate(c.created_at)})
                  </p>
                </div>
                {canEdit && (
                  <button type="button" onClick={() => onCancel(c.id)}
                    className="shrink-0 rounded-lg border border-[#EBC7C7] bg-white px-2.5 py-1 text-xs font-bold text-[#9B2C2C] hover:bg-[#FBEAEA]">
                    ביטול…
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="rounded-xl border border-line bg-white px-4 py-4 text-center text-sm text-ink-soft">עדיין לא נלקחו דפים במסכת זו</p>
      )}
      <p className="mt-3 text-xs text-ink-faint">שיוך דפים נעשה רק בטלפון ובנדרים. מכאן אפשר לצפות, לפתוח כרטיס נרשם ולבטל עם סיבה.</p>
    </Modal>
  )
}

function Stat({ value, label, free }: { value: number; label: string; free?: boolean }) {
  return (
    <div className={`rounded-lg border px-3.5 py-2.5 text-sm ${free ? FREE.box : 'border-line bg-sand text-ink-soft'}`}>
      <b className={`block text-2xl font-black leading-tight tabular-nums sm:text-[32px] ${free ? FREE.text : 'text-navy'}`}>
        {value.toLocaleString('he-IL')}
      </b>
      {label}
    </div>
  )
}

function TakenDaf({ daf, c, city, onOpen }: { daf: number; c: BoardCommitment; city: string | null; onOpen: () => void }) {
  const name = c.learner_name ?? 'ללא שם'
  return (
    <button type="button" onClick={onOpen}
      title={`דף ${rangeText(daf, daf)} · ${name}${city ? ` · ${city}` : ''} · ${sourceLabel(c.source)} · ${hebDate(c.created_at)}`}
      className="flex min-h-[54px] min-w-0 flex-col gap-0.5 rounded-lg border border-line bg-[#F3EEE2] px-2.5 py-1.5 text-right text-ink hover:border-navy hover:bg-white">
      <span className="text-[15px] font-black leading-tight text-ink-soft">{dafPlain(daf)}</span>
      <span className="truncate text-xs font-bold">{shortName(name)}</span>
    </button>
  )
}
