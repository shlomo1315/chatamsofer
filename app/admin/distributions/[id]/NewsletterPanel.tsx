'use client'
import { useEffect, useState } from 'react'
import { Plus, Loader2, Mail } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import { fetchJson } from '@/lib/newsletter/fetchJson'
import CampaignWizard, { type Campaign } from '@/app/admin/newsletter/[id]/CampaignWizard'
import CampaignStats from '@/app/admin/newsletter/[id]/CampaignStats'

// ─────────────────────────────────────────────────────────────────────────────
// ניוזלטר בתוך חלוקת חגים — אותו מנגנון בדיוק כמו /admin/newsletter
// (עורך, משתני מיזוג, תצוגה, שליחת בדיקה, שליחה, סטטיסטיקות), אבל הקהל
// נעול לחלוקה הזו ורשימת הקמפיינים מסוננת אליה.
// ─────────────────────────────────────────────────────────────────────────────

interface Row {
  id: string; name: string; status: string
  total_count: number; sent_count: number; failed_count: number; created_at: string
}

const STATUS: Record<string, { label: string; color: string }> = {
  draft:     { label: 'טיוטה',  color: 'bg-slate-100 text-slate-600' },
  scheduled: { label: 'מתוזמן', color: 'bg-sky-100 text-sky-700' },
  sending:   { label: 'בשליחה', color: 'bg-amber-100 text-amber-700' },
  paused:    { label: 'מושהה',  color: 'bg-orange-100 text-orange-700' },
  sent:      { label: 'נשלח',   color: 'bg-emerald-100 text-emerald-700' },
  cancelled: { label: 'בוטל',   color: 'bg-slate-100 text-slate-400' },
  failed:    { label: 'נכשל',   color: 'bg-rose-100 text-rose-700' },
}

// קמפיין שכבר נשלח (או בשליחה) מציגים כסטטיסטיקות ולא כעורך — כמו בדף הקמפיין.
const LIVE = ['sending', 'paused', 'sent']

export default function NewsletterPanel({ distributionId }: { distributionId: string }) {
  // ⚠️ אובייקט ה-toast מתחלף בכל רינדור; error יציב. תלות באובייקט גרמה
  // ללולאת טעינה בכל שגיאה (שגיאה → toast → רינדור → טעינה מחדש).
  const { error: toastError } = useToast()
  const toast = { error: toastError }
  const [rows, setRows] = useState<Row[] | null>(null)
  const [open, setOpen] = useState<Campaign | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchJson<{ campaigns?: Row[]; error?: string }>(`/api/admin/campaigns?distributionId=${distributionId}`)
      .then(({ ok, data }) => {
        if (cancelled) return
        if (!ok) toastError(data.error || 'טעינת הקמפיינים נכשלה')
        setRows(ok ? data.campaigns ?? [] : [])
      })
      .catch(e => { if (!cancelled) { toastError(e instanceof Error ? e.message : 'שגיאה'); setRows([]) } })
    return () => { cancelled = true }
  }, [distributionId, refresh, toastError])

  async function openCampaign(id: string) {
    const { ok, data } = await fetchJson<{ campaign?: Campaign; error?: string }>(`/api/admin/campaigns/${id}`)
    if (!ok || !data.campaign) { toast.error(data.error || 'פתיחת הקמפיין נכשלה'); return }
    setOpen(data.campaign)
  }

  async function create() {
    if (!name.trim()) return
    setBusy(true)
    try {
      const { ok, data } = await fetchJson<{ id?: string; error?: string }>('/api/admin/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), subject: name.trim(), from_department: 'mailing', distributionId }),
      })
      if (!ok || !data.id) throw new Error(data.error || 'יצירה נכשלה')
      setName('')
      await openCampaign(data.id)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'שגיאה')
    } finally { setBusy(false) }
  }

  function back() { setOpen(null); setRefresh(n => n + 1) }

  if (open) {
    // key: מעבר בין קמפיינים (או מעורך לסטטיסטיקה) מאפס את מצב הרכיב.
    return LIVE.includes(open.status)
      ? <CampaignStats key={open.id + open.status} campaign={open} onBack={back} />
      : <CampaignWizard key={open.id} campaign={open}
          embedded={{ distributionId, onBack: back, onSent: () => void openCampaign(open.id) }} />
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="mb-1 flex items-center gap-2 text-base font-bold text-slate-800">
          <Mail size={17} /> ניוזלטר לנרשמי החלוקה
        </h3>
        <p className="mb-4 text-xs text-slate-500">
          הקהל נבחר מתוך נרשמי החלוקה הזו: לפי בחירת מוקד, אישור, טעינה, מוקד מסוים או עיר.
          העורך, משתני המיזוג (כולל פרטי המוקד של כל משפחה) והשליחה זהים לניוזלטר הרגיל.
        </p>
        <div className="flex flex-wrap gap-2">
          <input value={name} onChange={e => setName(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') void create() }}
            placeholder="שם הקמפיין, למשל: תזכורת לבחירת מוקד"
            className="min-w-0 flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm
                       focus:border-gold focus:outline-none focus:ring-2 focus:ring-line" />
          <button onClick={() => void create()} disabled={busy || !name.trim()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-navy px-4 py-2.5 text-sm font-bold
                       text-white transition hover:bg-navy-dark disabled:opacity-40">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} קמפיין חדש
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {rows === null ? (
          <div className="p-8 text-center text-slate-400"><Loader2 className="inline animate-spin" /></div>
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-sm text-slate-400">עדיין לא נשלחו קמפיינים לחלוקה הזו.</p>
        ) : rows.map(r => {
          const meta = STATUS[r.status] ?? { label: r.status, color: 'bg-slate-100 text-slate-600' }
          return (
            <button key={r.id} onClick={() => void openCampaign(r.id)}
              className="flex w-full items-center justify-between gap-3 border-b border-slate-100 px-4 py-3
                         text-right last:border-0 hover:bg-slate-50">
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-slate-800">{r.name}</span>
                <span className="text-xs text-slate-400">
                  {new Date(r.created_at).toLocaleDateString('he-IL')}
                  {r.total_count > 0 && ` · ${r.sent_count}/${r.total_count} נשלחו`}
                  {r.failed_count > 0 && ` · ${r.failed_count} נכשלו`}
                </span>
              </span>
              <span className={`flex-shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.color}`}>{meta.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
