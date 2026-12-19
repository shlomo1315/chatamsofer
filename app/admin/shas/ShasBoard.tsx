'use client'
import { useState } from 'react'
import { Search } from 'lucide-react'
import { SEDARIM, dafCount, rangeLabel, sederByKey, tractateByKey, tractatesOf } from '@/lib/shas/catalog'
import {
  dafOwners, dafPlain, dafimText, freeRangesText, rangeText, shortName, sourceLabel, tractateState, type TractateState,
} from '@/lib/shas/admin'
import type { TractateCoverage } from '@/lib/shas/data'
import { FREE, hebDate, shortDate, type AdminLearner, type BoardCommitment, type Overview } from './types'

// לשונית "לוח הש"ס" — כיוון "מסכת ודפיה" (מוקאפ שאושר 20.12):
// מימין כל המסכתות לפי הסדרים, וליד כל אחת כמה דפים פנויים בה. משמאל כל דפי המסכת שנבחרה,
// כל דף בריבוע משלו: ירוק עם המילה "פנוי", או אפור עם שם מי שלקח. אין כאן שיוך — רק צפייה וביטול עם סיבה.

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

export default function ShasBoard({ overview, learners, canEdit, onOpenLearner, onCancel }: {
  overview: Overview
  learners: AdminLearner[]
  canEdit: boolean
  onOpenLearner: (id: string) => void
  onCancel: (commitmentId: string) => void
}) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<ListFilter>('all')
  const [selected, setSelected] = useState('shabbat')
  const [dafFilter, setDafFilter] = useState<DafFilter>('all')

  const coverage = new Map(overview.coverage.map((c) => [c.key, c]))
  const byLearner = new Map(learners.map((l) => [l.id, l]))
  const covOf = (key: string): TractateCoverage =>
    coverage.get(key) ?? { key, taken: 0, total: dafCount(tractateByKey(key)!), free: [] }

  const query = q.trim()
  const passes = (key: string, name: string) => {
    const st = tractateState(covOf(key))
    return (filter === 'all' || (filter === 'free' && st !== 'done') || (filter === 'done' && st === 'done')) &&
      (!query || name.includes(query))
  }

  const tr = tractateByKey(selected)!
  const cov = covOf(tr.key)
  const state = tractateState(cov)
  const freeCount = cov.total - cov.taken
  const rows = overview.commitments.filter((c) => c.tractate === tr.key).sort((a, b) => a.from_daf - b.from_daf)
  const owners = dafOwners(tr, rows)
  const learnerCount = new Set(rows.map((r) => r.learner_id)).size

  const select = (key: string) => {
    setSelected(key)
    setDafFilter('all')
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      document.getElementById('shas-pane')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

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
  const anyTractate = SEDARIM.some((s) => tractatesOf(s.key).some((t) => passes(t.key, t.name)))

  return (
    <div className="space-y-4">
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

      <div className="grid items-start gap-6 lg:grid-cols-[270px_minmax(0,1fr)]">
        {/* רשימת המסכתות */}
        <nav aria-label="מסכתות"
          className="max-h-[260px] overflow-y-auto rounded-xl border border-line bg-white px-1.5 pb-2.5 pt-1 lg:sticky lg:top-4 lg:max-h-[calc(100vh-120px)]">
          {SEDARIM.map((s) => {
            const list = tractatesOf(s.key).filter((t) => passes(t.key, t.name))
            if (!list.length) return null
            return (
              <div key={s.key}>
                <p className="mx-2.5 mb-1 mt-3 text-xs font-extrabold text-ink-faint">סדר {s.name}</p>
                {list.map((t) => {
                  const c = covOf(t.key)
                  const st = tractateState(c)
                  const on = t.key === tr.key
                  return (
                    <button key={t.key} type="button" aria-current={on} onClick={() => select(t.key)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-right text-[13px] font-bold ${on ? 'bg-navy text-white' : 'text-ink hover:bg-sand'}`}>
                      <span>{t.name}</span>
                      <span className={`whitespace-nowrap text-xs font-bold ${on ? 'text-[#E7C87A]' : st === 'done' ? 'text-[#8B6516]' : FREE.text}`}>
                        {st === 'done' ? 'הושלמה' : st === 'empty' ? 'פנויה כולה' : `${(c.total - c.taken).toLocaleString('he-IL')} פנויים`}
                      </span>
                    </button>
                  )
                })}
              </div>
            )
          })}
          {!anyTractate && <p className="px-3 py-4 text-sm text-ink-soft">לא נמצאה מסכת בשם הזה</p>}
        </nav>

        {/* המסכת שנבחרה */}
        <section id="shas-pane" aria-live="polite" className="scroll-mt-4 rounded-xl border border-line bg-white p-4 sm:px-6 sm:py-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-2xl font-black leading-tight text-navy sm:text-[32px]">מסכת {tr.name}</h2>
              <p className="mt-1 text-sm text-ink-soft">
                סדר {sederByKey(tr.seder)?.name} · דפים {rangeText(tr.firstDaf, tr.lastDaf)} · {dafimText(cov.total)}
              </p>
            </div>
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
        </section>
      </div>
    </div>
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
