'use client'
import { useEffect, useState } from 'react'
import { Loader2, X } from 'lucide-react'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import AudioFromData from '@/components/ui/AudioFromData'
import { useToast } from '@/components/ui/Toast'
import { cleanPhone, isValidPhone } from '@/lib/shas/data'
import { sourceLabel } from '@/lib/shas/admin'
import AssignForm from './AssignForm'
import { api, fmtDate, type AdminLearner } from './types'

const INPUT = 'w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-navy focus:outline-none focus:ring-2 focus:ring-navy/15 disabled:bg-paper'
const LABEL = 'mb-1 block text-xs font-bold text-ink-soft'

// כרטיס לומד — חלונית צד: פרטים לעריכה, הקלטות השם והעיר מהטלפון עם התמלול, ההתחייבויות ושיוך חדש.
// ⚠️ ההורה מרנדר עם key={learner.id}, כך שמעבר ללומד אחר מאפס את הטופס בלי סנכרון ב-effect.
export default function LearnerPanel({ learner: l, canEdit, onChanged, onClose }: {
  learner: AdminLearner
  canEdit: boolean
  onChanged: () => Promise<void>
  onClose: () => void
}) {
  const toast = useToast()
  const [fullName, setFullName] = useState(l.full_name ?? '')
  const [phone, setPhone] = useState(l.phone ?? '')
  const [city, setCity] = useState(l.city ?? '')
  const [notes, setNotes] = useState(l.notes ?? '')
  const [saving, setSaving] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [cancelId, setCancelId] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !cancelId) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, cancelId])

  const dirty = fullName !== (l.full_name ?? '') || phone !== (l.phone ?? '') || city !== (l.city ?? '') || notes !== (l.notes ?? '')
  const toCancel = l.commitments.find((c) => c.id === cancelId)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!fullName.trim()) { toast.error('השם לא יכול להיות ריק'); return }
    if (phone.trim() && !isValidPhone(cleanPhone(phone))) { toast.error('מספר טלפון לא תקין'); return }
    setSaving(true)
    try {
      await api('/api/admin/shas/learners', { method: 'PATCH', body: JSON.stringify({ id: l.id, fullName, phone, city, notes }) })
      toast.success('הפרטים נשמרו')
      await onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'השמירה נכשלה')
    } finally {
      setSaving(false)
    }
  }

  async function cancel() {
    if (!cancelId) return
    setCancelling(true)
    try {
      await api(`/api/admin/shas/commitments?id=${encodeURIComponent(cancelId)}`, { method: 'DELETE' })
      toast.success('ההתחייבות בוטלה')
      setCancelId(null)
      await onChanged()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'הביטול נכשל')
    } finally {
      setCancelling(false)
    }
  }

  const rec = (kind: 'name' | 'city') => `/api/admin/shas/recording?learnerId=${encodeURIComponent(l.id)}&kind=${kind}`

  return (
    <div className="fixed inset-0 z-40 flex" role="dialog" aria-modal="true" aria-labelledby="shas-learner-title">
      <button type="button" aria-label="סגירה" onClick={onClose} className="flex-1 bg-slate-900/30" />
      <aside className="flex h-full w-full max-w-md flex-col bg-white shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id="shas-learner-title" className="text-lg font-extrabold text-navy">{l.full_name ?? 'ללא שם'}</h2>
            <p className="text-xs text-ink-soft">
              <span className="ltr-num">{l.id_number}</span> · נרשם ב{sourceLabel(l.source) === 'ידני' ? 'אופן ידני' : sourceLabel(l.source)} · {fmtDate(l.created_at)}
              {l.is_test && <span className="mr-1.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">ניסיון</span>}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="סגירת הכרטיס" className="rounded-lg p-1.5 text-ink-soft hover:bg-sand hover:text-navy">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-4">
          <form onSubmit={save} className="space-y-3">
            <div>
              <label className={LABEL} htmlFor="shas-l-name">שם מלא</label>
              <input id="shas-l-name" className={INPUT} value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} disabled={!canEdit} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={LABEL} htmlFor="shas-l-phone">טלפון</label>
                <input id="shas-l-phone" className={`${INPUT} ltr-num`} inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} disabled={!canEdit} />
              </div>
              <div>
                <label className={LABEL} htmlFor="shas-l-city">עיר</label>
                <input id="shas-l-city" className={INPUT} value={city} onChange={(e) => setCity(e.target.value)} maxLength={80} disabled={!canEdit} />
              </div>
            </div>
            <div>
              <label className={LABEL} htmlFor="shas-l-notes">הערות</label>
              <textarea id="shas-l-notes" className={INPUT} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} disabled={!canEdit} />
            </div>
            {canEdit && (
              <button type="submit" disabled={saving || !dirty} className="inline-flex items-center gap-2 rounded-lg bg-navy px-4 py-2 text-sm font-bold text-white hover:bg-navy/90 disabled:opacity-50">
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} שמירת הפרטים
              </button>
            )}
          </form>

          {(l.has_name_audio || l.has_city_audio || l.name_transcript || l.city_transcript) && (
            <section className="space-y-3">
              <h3 className="text-sm font-bold text-navy">הקלטות מהטלפון</h3>
              {([['name', 'השם', l.has_name_audio, l.name_transcript], ['city', 'העיר', l.has_city_audio, l.city_transcript]] as const).map(([kind, label, has, transcript]) =>
                (has || transcript) && (
                  <div key={kind} className="space-y-1.5 rounded-lg border border-line p-3">
                    <p className="text-xs font-bold text-ink-soft">{label}</p>
                    <p className="text-sm text-ink">{transcript ? <>תמלול: <b>{transcript}</b></> : <span className="text-ink-soft">אין תמלול</span>}</p>
                    {has && <AudioFromData url={rec(kind)} />}
                  </div>
                ))}
            </section>
          )}

          <section>
            <h3 className="mb-2 text-sm font-bold text-navy">קיבל על עצמו ({l.commitments.length})</h3>
            {l.commitments.length === 0 ? (
              <p className="rounded-lg bg-paper px-3 py-3 text-center text-sm text-ink-soft">אין התחייבויות במחזור הנוכחי</p>
            ) : (
              <ul className="divide-y divide-line rounded-lg border border-line">
                {l.commitments.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <p className="font-bold text-ink">{c.label}</p>
                      <p className="text-xs text-ink-soft">{c.to_daf - c.from_daf + 1} דפים · {sourceLabel(c.source)} · {fmtDate(c.created_at)}</p>
                    </div>
                    {canEdit && (
                      <button type="button" onClick={() => setCancelId(c.id)} className="shrink-0 rounded-lg border border-rose-200 px-3 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50">
                        ביטול
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {canEdit && <AssignForm learnerId={l.id} from={from} to={to} onFrom={setFrom} onTo={setTo} onDone={onChanged} />}
        </div>
      </aside>

      <ConfirmDialog open={!!toCancel} danger title="ביטול התחייבות" confirmLabel={cancelling ? 'מבטל…' : 'ביטול ההתחייבות'} cancelLabel="חזרה"
        message={toCancel ? <>לבטל את <b>{toCancel.label}</b>? הדפים יחזרו להיות פנויים.</> : ''}
        onConfirm={() => { if (!cancelling) void cancel() }} onCancel={() => setCancelId(null)} />
    </div>
  )
}
