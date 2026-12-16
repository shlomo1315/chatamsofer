'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import Tabs from '@/components/ui/Tabs'
import { TOTAL_DAFIM } from '@/lib/shas/catalog'
import { percent } from '@/lib/shas/admin'
import ShasBoard from './ShasBoard'
import ShasLearners from './ShasLearners'
import ShasSettingsTab from './ShasSettingsTab'
import LearnerPanel from './LearnerPanel'
import { api, type AdminLearner, type Overview } from './types'

// מסך חלוקת הש"ס: כותרת עם מצב ומונה כללי, ושלוש לשוניות. כל הנתונים נטענים יחד ונטענים מחדש אחרי כל שינוי.
export default function ShasClient({ canEdit }: { canEdit: boolean }) {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [learners, setLearners] = useState<AdminLearner[]>([])
  const [error, setError] = useState<string | null>(null)
  const [openLearnerId, setOpenLearnerId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [o, l] = await Promise.all([
        api<Overview>('/api/admin/shas/overview'),
        api<{ learners: AdminLearner[] }>('/api/admin/shas/learners'),
      ])
      setOverview(o)
      setLearners(l.learners)
      setError(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'הטעינה נכשלה')
    }
  }, [])

  // טעינה ראשונה מה-API (אסינכרונית, לא סנכרון state)
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load() }, [load])

  const openLearner = useMemo(() => learners.find((l) => l.id === openLearnerId) ?? null, [learners, openLearnerId])

  if (!overview) {
    return (
      <div className="space-y-6">
        <PageHeader title='חלוקת הש"ס' />
        {error
          ? <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>
          : <div className="flex items-center gap-2 py-16 justify-center text-ink-soft"><Loader2 className="h-5 w-5 animate-spin" aria-hidden /> טוען…</div>}
      </div>
    )
  }

  const { cycle, settings, totals } = overview
  const pct = percent(totals.taken, TOTAL_DAFIM)

  return (
    <div className="space-y-6">
      <PageHeader title='חלוקת הש"ס' subtitle={`עד כ"ה תשרי ${cycle.label}${cycle.current_round > 1 ? ` · סבב ${cycle.current_round}` : ''}`}>
        {settings.open
          ? <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-800">פתוח לציבור</span>
          : <span className="rounded-full border border-amber-200 bg-amber-50 px-3 py-1 text-sm font-bold text-amber-900">סגור לציבור — מצב ניסיון</span>}
      </PageHeader>

      {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}

      <section aria-label="התקדמות כללית" className="rounded-xl border border-line bg-white px-5 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="text-sm text-ink-soft">
            <span className="text-2xl font-black text-navy">{totals.taken.toLocaleString('he-IL')}</span>
            {' '}מתוך {TOTAL_DAFIM.toLocaleString('he-IL')} דפים נלקחו
          </p>
          <p className="text-sm text-ink-soft">
            <span className="font-bold text-navy">{pct}%</span>
            {' · '}{totals.learners.toLocaleString('he-IL')} לומדים
          </p>
        </div>
        <div className="mt-3 h-2.5 rounded-full bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={TOTAL_DAFIM} aria-valuenow={totals.taken}>
          <div className="h-full rounded-full bg-navy transition-all" style={{ width: `${pct}%` }} />
        </div>
      </section>

      <Tabs tabs={[
        {
          key: 'board', label: 'לוח הש"ס',
          content: <ShasBoard overview={overview} learners={learners} canEdit={canEdit} onChanged={load} onOpenLearner={setOpenLearnerId} />,
        },
        {
          key: 'learners', label: `לומדים (${learners.length.toLocaleString('he-IL')})`,
          content: <ShasLearners learners={learners} canEdit={canEdit} onChanged={load} onOpenLearner={setOpenLearnerId} />,
        },
        {
          key: 'settings', label: 'הגדרות',
          content: <ShasSettingsTab settings={settings} canEdit={canEdit} onChanged={load} />,
        },
      ]} />

      {openLearner && (
        <LearnerPanel key={openLearner.id} learner={openLearner} canEdit={canEdit} onChanged={load} onClose={() => setOpenLearnerId(null)} />
      )}
    </div>
  )
}
