'use client'
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import AudioFromData from '@/components/ui/AudioFromData'
import { useToast } from '@/components/ui/Toast'
import { tractateByKey, dafCount } from '@/lib/shas/catalog'
import { cleanPhone, isValidPhone } from '@/lib/shas/data'
import { dafimText, timeAgo } from '@/lib/shas/admin'
import { EVENT_SOURCE_LABEL, eventText } from '@/lib/shas/eventText'
import { EventIcon, SourceChip } from './EventBits'
import { api, hebDate, hhmm, shortDate, type AdminLearner, type ShasEvent } from './types'

const INPUT = 'w-full rounded-lg border border-line-strong bg-white px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none focus:ring-2 focus:ring-navy/15 disabled:bg-sand'
const LABEL = 'mb-1 block text-xs font-bold text-ink-soft'

export type LearnerTab = 'commit' | 'hist' | 'det' | 'calls'

// כרטיס נרשם — חלון באמצע המסך (מוקאפ שאושר 20.12): לימודים · היסטוריה · פרטים · שיחות.
// ההיסטוריה מיומן shas_events. אין כאן שיוך דפים — רק ביטול עם סיבה ועריכת פרטים (נרשמת ביומן).
// ⚠️ ההורה מרנדר עם key={learner.id}, כך שמעבר לנרשם אחר מאפס את הטופס בלי סנכרון ב-effect.
export default function LearnerCard({ learner: l, canEdit, initialTab = 'commit', refreshKey, onChanged, onClose, onCancel }: {
  learner: AdminLearner
  canEdit: boolean
  initialTab?: LearnerTab
  /** משתנה אחרי כל טעינה מחדש של המסך — טוען שוב את ההיסטוריה */
  refreshKey: number
  onChanged: () => Promise<void>
  onClose: () => void
  onCancel: (commitmentId: string) => void
}) {
  const toast = useToast()
  const [tab, setTab] = useState<LearnerTab>(initialTab)
  const [events, setEvents] = useState<ShasEvent[] | null>(null)
  const [fullName, setFullName] = useState(l.full_name ?? '')
  const [phone, setPhone] = useState(l.phone ?? '')
  const [city, setCity] = useState(l.city ?? '')
  const [cities, setCities] = useState<string[]>([])
  const [notes, setNotes] = useState(l.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)

  const loadEvents = useCallback(async () => {
    try {
      const r = await api<{ events: ShasEvent[] }>(`/api/admin/shas/events?learnerId=${encodeURIComponent(l.id)}`)
      setEvents(r.events)
    } catch {
      setEvents([])
    }
  }, [l.id])
  // טעינת ההיסטוריה מה-API (אסינכרונית), גם אחרי כל שינוי במסך
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void loadEvents() }, [loadEvents, refreshKey])
  useEffect(() => {
    if (!canEdit) return
    api<{ cities: string[] }>('/api/admin/shas/cities').then((r) => setCities(r.cities)).catch(() => {})
  }, [canEdit])

  const dafim = l.commitments.reduce((n, c) => n + c.to_daf - c.from_daf + 1, 0)
  const calls = (events ?? []).filter((e) => e.kind === 'call' || e.kind === 'login')
  const lastAt = events?.[0]?.created_at ?? l.created_at
  const dirty = fullName !== (l.full_name ?? '') || phone !== (l.phone ?? '') || city !== (l.city ?? '') || notes !== (l.notes ?? '')
  const rec = (kind: 'name' | 'city') => `/api/admin/shas/recording?learnerId=${encodeURIComponent(l.id)}&kind=${kind}`

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!fullName.trim()) { toast.error('השם לא יכול להיות ריק'); return }
    if (phone.trim() && !isValidPhone(cleanPhone(phone))) { toast.error('מספר טלפון לא תקין'); return }
    setSaving(true)
    try {
      await api('/api/admin/shas/learners', { method: 'PATCH', body: JSON.stringify({ id: l.id, fullName, phone, city, notes }) })
      toast.success('הפרטים נשמרו ונרשמו בהיסטוריה')
      await onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'השמירה נכשלה')
    } finally {
      setSaving(false)
    }
  }

  // מחיקה מלאה: הדפים מתפנים והת"ז יכולה להירשם מחדש (גם לבדיקות חוזרות)
  async function remove() {
    if (deleting) return
    setDeleting(true)
    try {
      await api(`/api/admin/shas/learners?id=${encodeURIComponent(l.id)}`, { method: 'DELETE' })
      toast.success('הנרשם נמחק, ואפשר לרשום את תעודת הזהות מחדש')
      onClose()
      await onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'המחיקה נכשלה')
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  const tabs: { key: LearnerTab; label: string; count?: number }[] = [
    { key: 'commit', label: 'לימודים', count: l.commitments.length },
    { key: 'hist', label: 'היסטוריה', count: events?.length },
    { key: 'det', label: 'פרטים' },
    { key: 'calls', label: 'שיחות', count: events ? calls.length : undefined },
  ]

  return (
    <>
    <Modal open onClose={() => { if (!confirmDelete) onClose() }} title={l.full_name ?? 'ללא שם'} size="xl">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-ink-soft">
        {l.is_test && <span className="rounded-full border border-[#EED9A8] bg-[#FBF0D6] px-2.5 py-0.5 text-xs font-bold text-[#8A5A00]">ניסיון</span>}
        {!l.complete && <span className="rounded-full border border-[#EBC7C7] bg-[#FBEAEA] px-2.5 py-0.5 text-xs font-bold text-[#9B2C2C]">לא השלים רישום</span>}
        <span className="tabular-nums">ת״ז <span className="ltr-num">{l.id_number}</span></span>
        {l.phone && <span className="ltr-num tabular-nums">{l.phone}</span>}
        {l.city && <span>{l.city}</span>}
        <SourceChip source={l.source} prefix="נרשם ב" />
        {canEdit && (
          <button type="button" onClick={() => setConfirmDelete(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#EBC7C7] bg-white px-2.5 py-1 text-xs font-bold text-[#9B2C2C] hover:bg-[#FBEAEA] sm:ms-auto">
            <Trash2 className="h-3.5 w-3.5" aria-hidden /> מחיקת הנרשם
          </button>
        )}
      </div>

      {(l.has_name_audio || l.has_city_audio || l.name_transcript || l.city_transcript) && (
        <section aria-label="הקלטות מהטלפון" className="mb-4 grid gap-3 sm:grid-cols-2">
          {([['name', 'השם', l.has_name_audio, l.name_transcript], ['city', 'העיר', l.has_city_audio, l.city_transcript]] as const).map(([kind, label, has, transcript]) =>
            (has || transcript) && (
              <div key={kind} className="space-y-1.5 rounded-lg border border-line bg-white p-3">
                <p className="text-sm text-ink">הקלטת {label} · {transcript ? <>תמלול: <b>{transcript}</b></> : <span className="text-ink-soft">אין תמלול</span>}</p>
                {has && <AudioFromData url={rec(kind)} />}
              </div>
            ))}
        </section>
      )}

      <div className="mb-4 flex flex-wrap gap-x-7 gap-y-2">
        <CardStat value={dafim.toLocaleString('he-IL')} label="דפים" />
        <CardStat value={l.commitments.length.toLocaleString('he-IL')} label="לימודים" />
        <CardStat value={hebDate(l.created_at)} label={`נרשם · ${shortDate(l.created_at)}`} />
        <CardStat value={timeAgo(lastAt)} label="פעילות אחרונה" />
      </div>

      <div className="mb-4 flex gap-0.5 border-b border-line" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-bold ${tab === t.key ? 'border-gold text-navy' : 'border-transparent text-ink-soft hover:text-navy'}`}>
            {t.label}{t.count !== undefined && <span className="ms-1 font-medium text-ink-faint">({t.count})</span>}
          </button>
        ))}
      </div>

      {tab === 'commit' && (l.commitments.length ? (
        <ul className="divide-y divide-[#F3EEE2] rounded-xl border border-line bg-white">
          {l.commitments.map((c) => {
            const tr = tractateByKey(c.tractate)
            const total = tr ? dafCount(tr) : 1
            return (
              <li key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="font-extrabold text-ink">{c.label}</p>
                  <p className="text-xs text-ink-faint">
                    {dafimText(c.to_daf - c.from_daf + 1)} · {EVENT_SOURCE_LABEL[c.source] ?? c.source} · {hebDate(c.created_at)} ({shortDate(c.created_at)})
                  </p>
                  {tr && (
                    <span className="relative mt-1.5 block h-1 rounded-sm bg-[#F3EEE2]" style={{ width: Math.max(30, Math.min(180, total)) }} aria-hidden>
                      <span className="absolute top-0 h-1 rounded-sm bg-navy"
                        style={{ right: `${((c.from_daf - tr.firstDaf) / total) * 100}%`, width: `${Math.max(2, ((c.to_daf - c.from_daf + 1) / total) * 100)}%` }} />
                    </span>
                  )}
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
      ) : <Empty text={l.complete ? 'אין לימודים בסבב הנוכחי' : 'הרישום לא הושלם: מילא פרטים ולא בחר דפים'} />)}

      {tab === 'hist' && (events === null ? <Loading /> : events.length ? (
        <ul className="relative pe-0 ps-0">
          <span className="absolute bottom-1.5 right-[13px] top-1.5 w-px bg-line-strong" aria-hidden />
          {events.map((e) => {
            const t = eventText(e)
            return (
              <li key={e.id} className="relative grid grid-cols-[28px_minmax(0,1fr)_auto] gap-3 pb-4">
                <EventIcon kind={e.kind} ring />
                <span className="pt-0.5 text-sm text-ink">
                  {t.title}
                  <small className="block text-xs text-ink-faint">{[EVENT_SOURCE_LABEL[e.source], t.sub].filter(Boolean).join(' · ')}</small>
                </span>
                <span className="whitespace-nowrap pt-1 text-left text-xs text-ink-soft">
                  {hebDate(e.created_at)}<br />{shortDate(e.created_at)} · {hhmm(e.created_at)}
                </span>
              </li>
            )
          })}
        </ul>
      ) : <Empty text="אין אירועים ביומן" />)}

      {tab === 'det' && (
        <form onSubmit={save}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL} htmlFor="shas-l-name">שם מלא</label>
              <input id="shas-l-name" className={INPUT} value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} disabled={!canEdit} />
            </div>
            <div>
              <label className={LABEL} htmlFor="shas-l-city">עיר</label>
              <input id="shas-l-city" className={INPUT} list="shas-cities" autoComplete="off" placeholder="הקלידו ובחרו מהרשימה"
                value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} disabled={!canEdit} />
              <datalist id="shas-cities">{cities.map((c) => <option key={c} value={c} />)}</datalist>
            </div>
            <div>
              <label className={LABEL} htmlFor="shas-l-phone">טלפון</label>
              <input id="shas-l-phone" className={`${INPUT} ltr-num text-right`} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} disabled={!canEdit} />
            </div>
            <div>
              <label className={LABEL} htmlFor="shas-l-id">ת״ז</label>
              <input id="shas-l-id" className={`${INPUT} ltr-num text-right`} value={l.id_number} disabled />
            </div>
          </div>
          <div className="mt-3">
            <label className={LABEL} htmlFor="shas-l-notes">הערות</label>
            <textarea id="shas-l-notes" className={INPUT} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} disabled={!canEdit} />
          </div>

          {canEdit && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="submit" disabled={saving || !dirty}
                className="inline-flex items-center gap-2 rounded-lg bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy-soft disabled:opacity-50">
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} שמירת הפרטים
              </button>
              <span className="text-xs text-ink-faint">כל שינוי נשמר בהיסטוריה: מי שינה, מה היה ומה נהיה</span>
            </div>
          )}
        </form>
      )}

      {tab === 'calls' && (events === null ? <Loading /> : calls.length ? (
        <ul className="divide-y divide-[#F3EEE2] rounded-xl border border-line bg-white">
          {calls.map((e) => {
            const t = eventText(e)
            return (
              <li key={e.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="font-extrabold text-ink">{t.title}</p>
                  <p className="text-xs text-ink-faint">{[t.sub, `${hebDate(e.created_at)} · ${shortDate(e.created_at)} · ${hhmm(e.created_at)}`].filter(Boolean).join(' · ')}</p>
                </div>
                <SourceChip source={e.source} />
              </li>
            )
          })}
        </ul>
      ) : <Empty text="אין שיחות מתועדות" />)}
    </Modal>
    <ConfirmDialog open={confirmDelete} danger title="מחיקת נרשם" confirmLabel={deleting ? 'מוחק…' : 'מחיקה'} cancelLabel="חזרה"
      message={<><b>{l.full_name ?? 'ללא שם'}</b> · ת״ז {l.id_number}<br />יימחקו הפרטים, ההיסטוריה, ההקלטות ו-{dafimText(dafim)} שקיבל על עצמו. הדפים יחזרו להיות פנויים, ואפשר יהיה להירשם מחדש עם אותה ת״ז. אי אפשר לשחזר.</>}
      onConfirm={() => void remove()} onCancel={() => { if (!deleting) setConfirmDelete(false) }} />
    </>
  )
}

function CardStat({ value, label }: { value: string; label: string }) {
  return (
    <div className="text-xs text-ink-soft">
      <b className="block text-2xl font-black leading-tight text-navy tabular-nums">{value}</b>
      {label}
    </div>
  )
}

const Empty = ({ text }: { text: string }) => (
  <p className="rounded-xl border border-line bg-white px-4 py-5 text-center text-sm text-ink-soft">{text}</p>
)

const Loading = () => (
  <div className="flex items-center justify-center gap-2 py-8 text-sm text-ink-soft"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> טוען…</div>
)
