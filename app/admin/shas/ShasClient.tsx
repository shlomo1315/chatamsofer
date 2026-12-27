'use client'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import PageHeader from '@/components/ui/PageHeader'
import Tabs from '@/components/ui/Tabs'
import { tractateState } from '@/lib/shas/admin'
import ShasBoard from './ShasBoard'
import ShasLearners, { type LearnerRow } from './ShasLearners'
import ShasActivity from './ShasActivity'
import ShasSettingsTab from './ShasSettingsTab'
import LearnerCard, { type LearnerTab } from './LearnerCard'
import CancelDialog from './CancelDialog'
import { api, type AdminLearner, type Overview, type ShasEvent } from './types'

const EVENT_DAYS = 30
const REFRESH_MS = 30_000

// מסך חלוקת הש"ס (מוקאפ שאושר 20.12): כותרת עם שורת עובדות (בלי "X מתוך 2,711"), וארבע לשוניות —
// לוח הש"ס (כרטיסי מסכתות) · נרשמים · פעילות · ערוצים והגדרות. כרטיס נרשם וביטול נפתחים באמצע המסך.
// 🔴 אין כאן רישום ולא שיוך דפים — רק בטלפון ובנדרים. מכאן: צפייה, עריכת פרטים וביטול עם סיבה (הכל ביומן).
// הנתונים נטענים יחד, מתרעננים כל 30 שניות כשהמסך גלוי, ואחרי כל שינוי.
export default function ShasClient({ canEdit }: { canEdit: boolean }) {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [learners, setLearners] = useState<AdminLearner[]>([])
  const [events, setEvents] = useState<ShasEvent[]>([])
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [now, setNow] = useState(0)
  const [openLearner, setOpenLearner] = useState<{ id: string; tab: LearnerTab } | null>(null)
  const [cancelId, setCancelId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [o, l, e] = await Promise.all([
        api<Overview>('/api/admin/shas/overview'),
        api<{ learners: AdminLearner[] }>('/api/admin/shas/learners'),
        api<{ events: ShasEvent[] }>(`/api/admin/shas/events?days=${EVENT_DAYS}`),
      ])
      setOverview(o)
      setLearners(l.learners)
      setEvents(e.events)
      setError(null)
      setRefreshKey((k) => k + 1)
      setNow(Date.now())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'הטעינה נכשלה')
    }
  }, [])

  // טעינה ראשונה ורענון תקופתי מה-API (אסינכרוני, לא סנכרון state)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load()
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, REFRESH_MS)
    return () => window.clearInterval(t)
  }, [load])

  const byId = useMemo(() => new Map(learners.map((l) => [l.id, l])), [learners])
  const rows: LearnerRow[] = useMemo(() => {
    const last = new Map<string, string>()
    for (const e of events) if (!last.has(e.learner_id)) last.set(e.learner_id, e.created_at)
    return learners.map((l) => {
      const fromCommit = l.commitments.reduce((m, c) => (c.created_at > m ? c.created_at : m), l.created_at)
      const fromLog = last.get(l.id)
      return { ...l, last_at: fromLog && fromLog > fromCommit ? fromLog : fromCommit }
    })
  }, [learners, events])

  const openCard = useCallback((id: string, tab: LearnerTab = 'commit') => setOpenLearner({ id, tab }), [])
  const card = openLearner ? byId.get(openLearner.id) ?? null : null
  const toCancel = cancelId ? overview?.commitments.find((c) => c.id === cancelId) ?? null : null

  if (!overview) {
    return (
      <div className="space-y-6">
        <PageHeader title='חלוקת הש"ס' />
        {error
          ? <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>
          : <div className="flex items-center justify-center gap-2 py-16 text-ink-soft"><Loader2 className="h-5 w-5 animate-spin" aria-hidden /> טוען…</div>}
      </div>
    )
  }

  const { cycle, settings } = overview
  const done = overview.coverage.filter((c) => tractateState(c) === 'done').length
  const empty = overview.coverage.filter((c) => tractateState(c) === 'empty').length
  const todayStr = new Date(now).toDateString()
  // 🔴 נרשם = מי שבחר דפים. מי שרק מילא פרטים מופיע בסינון "לא השלימו רישום" בלבד
  const registered = learners.filter((l) => l.complete)
  const regToday = registered.filter((l) => new Date(l.created_at).toDateString() === todayStr).length
  const daysLeft = Math.max(0, Math.ceil((new Date(cycle.yahrzeit_date).getTime() - now) / 86_400_000))

  const facts: { n: number; label: string; gold?: boolean }[] = [
    { n: registered.length, label: 'נרשמים' },
    { n: done, label: 'מסכתות הושלמו' },
    { n: empty, label: 'מסכתות עדיין פנויות כולן' },
    { n: regToday, label: 'נרשמו היום' },
    { n: daysLeft, label: 'ימים עד כ״ה תשרי', gold: true },
  ]

  return (
    <div className="space-y-5">
      <PageHeader title='חלוקת הש"ס'
        subtitle={`לימוד כל הש"ס עד יום ההילולא, כ"ה בתשרי ${cycle.label}${cycle.current_round > 1 ? ` · סבב ${cycle.current_round}` : ''} · רישום בטלפון ובנדרים בלבד`}>
        {settings.open
          ? <span className="rounded-full border border-[#CFE2D4] bg-[#E8F1EA] px-3 py-1 text-xs font-bold text-[#2F6B4F]">● פתוח לציבור</span>
          : <span className="rounded-full border border-[#EED9A8] bg-[#FBF0D6] px-3 py-1 text-xs font-bold text-[#8A5A00]">● סגור לציבור · מצב ניסיון</span>}
      </PageHeader>

      {error && <p role="alert" className="rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}

      <div className="flex flex-wrap border-y border-line" aria-label="עובדות">
        {facts.map((f, i) => (
          <div key={f.label} className={`py-3 pe-4 sm:pe-7 ${i ? 'border-s border-line ps-4 sm:ps-6' : ''}`}>
            <b className={`block text-xl font-black leading-tight tabular-nums sm:text-2xl ${f.gold ? 'text-gold' : 'text-navy'}`}>{f.n.toLocaleString('he-IL')}</b>
            <span className="text-xs text-ink-soft">{f.label}</span>
          </div>
        ))}
      </div>

      <Tabs tabs={[
        {
          key: 'board', label: 'לוח הש"ס',
          content: <ShasBoard overview={overview} learners={learners} canEdit={canEdit} locked={!!cancelId} onOpenLearner={openCard} onCancel={setCancelId} />,
        },
        {
          key: 'learners', label: `נרשמים (${registered.length.toLocaleString('he-IL')})`,
          content: <ShasLearners learners={rows} onOpenLearner={openCard} />,
        },
        {
          key: 'activity', label: 'פעילות',
          content: <ShasActivity events={events} days={EVENT_DAYS} now={now} learners={byId} onOpenLearner={(id) => openCard(id, 'hist')} />,
        },
        {
          key: 'settings', label: 'ערוצים והגדרות',
          content: <ShasSettingsTab settings={settings} canEdit={canEdit} onChanged={load} events={events} learners={learners} />,
        },
      ]} />

      {card && (
        <LearnerCard key={card.id} learner={card} canEdit={canEdit} initialTab={openLearner?.tab} refreshKey={refreshKey}
          onChanged={load} onClose={() => { if (!cancelId) setOpenLearner(null) }} onCancel={setCancelId} />
      )}

      {toCancel && (
        <CancelDialog
          commitment={{ id: toCancel.id, label: toCancel.label, learnerName: toCancel.learner_name, dafim: toCancel.to_daf - toCancel.from_daf + 1 }}
          onClose={() => setCancelId(null)} onDone={load} />
      )}
    </div>
  )
}
